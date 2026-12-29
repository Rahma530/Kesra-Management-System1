// KMS Executive Assistant — hourly proactive analysis (item 5 of the agreed priority order).
//
// Triggered ONLY by Supabase's own pg_cron job (see the migration this ships with), never by the
// artifact or by any viewer directly — there is no "email" here because this isn't acting on
// behalf of any one manager. Runs once an hour, for everyone who opens the artifact, instead of
// each manager's own question triggering its own AI call (that's executive-assistant-ask, a
// separate, deliberately per-question function).
//
// Flow:
//  1. Fetch the same real KPI facts executive-assistant-get-dashboard already exposes, via its
//     internal (viewer-less) path — never re-derive the KPI formulas a third time here.
//  2. Ask the AI model once: is there anything in these facts an executive should be told about
//     this hour (an urgent contract, an overdue-tasks spike, a strong/weak target pace, etc)?
//     Told explicitly to answer exactly "NONE" when nothing stands out, rather than invent a
//     finding just to have something to say.
//  3. If not NONE, insert one row into executive_assistant_findings (service role only — see the
//     table's own RLS comment). The artifact reads this table back via executive-assistant-get-findings.
//
// This intentionally does NOT try to avoid repeating a similar finding across consecutive hours
// (e.g. the same overdue-contract warning firing again next hour) — flagged as a known, deferred
// refinement, not silently solved here.
//
// Analysis depth (2026-12-29, her explicit call after reviewing the CPU-load trade-offs of each
// level): the facts JSON now also carries renewalsDueSoonDetail (client NAMES behind the
// renewals-due-soon count, not just the number) on this internal path only — this adds no new
// query, just one more selected column on a query that already ran, so it adds no measurable CPU
// load. A deeper level (comparing against several past revenue cycles) was explicitly deferred:
// that would multiply the existing revenue queries by however many cycles are compared, against
// tables with no dedicated date-range index yet — any CPU-heavier change like that is on hold
// until the project moves off the shared instance onto its own VPS.
import { createClient } from 'npm:@supabase/supabase-js@2.114.0';

const supabaseUrl = Deno.env.get('SUPABASE_URL') || '';
const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
const enabled = Deno.env.get('EXEC_ASSISTANT_VIEWERS_ENABLED') === 'true';
const internalSecret = Deno.env.get('EXEC_ASSISTANT_INTERNAL_SECRET') || '';
// Same dedicated, free Gemini key as executive-assistant-ask (her choice, see that function's own
// comment) — a separate key from ai-router's shared GEMINI_API_KEY, so neither reports nor this
// hourly job compete with each other's usage.
const geminiApiKey = Deno.env.get('EXEC_ASSISTANT_GEMINI_API_KEY') || '';
// Default is gemini-3.8-flash: the strongest model still on Gemini's free tier as of
// 2026-12-29 (outperforms the older gemini-2.5-pro on nearly every shared benchmark —
// reasoning, coding, multimodal — while 2.5-pro is the only other free-tier Pro-class model).
const geminiModel = Deno.env.get('EXEC_ASSISTANT_GEMINI_MODEL') || 'gemini-3.8-flash';

Deno.serve(async (req) => {
  // No CORS/Origin handling here on purpose — this function is never called from a browser, only
  // from pg_cron (server-to-server), so there is no artifact Origin to allow.
  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ error: 'Method not allowed.' }), { status: 405 });
  }
  if (!enabled || !supabaseUrl || !serviceKey || !internalSecret) {
    return new Response(JSON.stringify({ error: 'Not enabled.' }), { status: 503 });
  }
  if (!geminiApiKey) {
    return new Response(JSON.stringify({ error: 'AI model not configured.' }), { status: 503 });
  }

  const admin = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });

  let facts: Record<string, unknown>;
  try {
    const dashRes = await fetch(`${supabaseUrl}/functions/v1/executive-assistant-get-dashboard`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'apikey': serviceKey,
        'Authorization': `Bearer ${serviceKey}`,
      },
      body: JSON.stringify({ internalSecret }),
    });
    facts = await dashRes.json();
    if (!dashRes.ok || facts.error) {
      return new Response(JSON.stringify({ error: 'Could not load KMS data.' }), { status: 502 });
    }
  } catch {
    return new Response(JSON.stringify({ error: 'Could not reach KMS data.' }), { status: 502 });
  }

  const systemPrompt = `انتي مساعد تنفيذي لنظام KMS. هتدّيلك أرقام حقيقية عن الوضع الحالي (JSON)، ومطلوب منك تقولي لو فيه حاجة تستاهل إن مدير تنفيذي يعرفها دلوقتي — زي عقد قريب من الانتهاء بشكل عاجل، ارتفاع ملحوظ في المهام المتأخرة، تحقيق أو تقصير واضح في الـ Target، أو أي حاجة شاذة تانية واضحة من الأرقام.
القواعد:
- اتكلمي بس من الأرقام دي، من غير أي افتراض: ${JSON.stringify(facts)}
- لو فيه عميل بالاسم جوا renewalsDueSoonDetail قريب من الانتهاء وتستاهل تنبيه، اذكري اسمه صراحة بدل ما تقولي "فيه عميل" بس.
- لو مفيش حاجة فعلًا تستاهل تنبيه (الوضع طبيعي)، ردي بالكلمة "NONE" فقط، من غير أي كلام تاني.
- لو فيه حاجة تستاهل، ردي بجملة أو جملتين بالعربي المصري (مصطلحات تقنية بالإنجليزي لو لزم)، ومستوى الخطورة بعدها على سطر منفصل بالظبط بالشكل: SEVERITY: info أو SEVERITY: warning أو SEVERITY: urgent.`;

  let resultText = '';
  try {
    const geminiRes = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${geminiModel}:generateContent`, {
      method: 'POST',
      headers: { 'x-goog-api-key': geminiApiKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: 'حلل الأرقام الحالية وقولي لو فيه تنبيه يستاهل.' }] }],
        systemInstruction: { parts: [{ text: systemPrompt }] },
        generationConfig: { maxOutputTokens: 250 },
      }),
    });
    if (!geminiRes.ok) {
      return new Response(JSON.stringify({ error: 'AI model request failed.' }), { status: 502 });
    }
    const data = await geminiRes.json().catch(() => null);
    resultText = (data?.candidates?.[0]?.content?.parts || [])
      .map((p: { text?: string }) => p.text || '')
      .join('')
      .trim();
  } catch {
    return new Response(JSON.stringify({ error: 'AI model request failed.' }), { status: 502 });
  }

  if (!resultText || resultText.toUpperCase().startsWith('NONE')) {
    return new Response(JSON.stringify({ inserted: false, reason: 'No notable finding this hour.' }), { status: 200 });
  }

  const severityMatch = resultText.match(/SEVERITY:\s*(info|warning|urgent)/i);
  const severity = (severityMatch?.[1] || 'info').toLowerCase();
  const findingText = resultText.replace(/SEVERITY:\s*(info|warning|urgent)/i, '').trim();

  const { error: insertError } = await admin.from('executive_assistant_findings').insert({
    finding_text: findingText,
    severity,
  });
  if (insertError) {
    return new Response(JSON.stringify({ error: 'Could not store finding.' }), { status: 500 });
  }

  return new Response(JSON.stringify({ inserted: true, severity }), { status: 200 });
});
