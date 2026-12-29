// KMS Executive Assistant — returns the latest real proactive findings for the artifact's chat
// feed, replacing the hardcoded demo `proactiveFindings` array. Every viewer reads the SAME rows
// here (written once an hour by executive-assistant-generate-finding) — no AI call happens on
// this path, so opening the artifact or switching its language never costs anything.
import { createClient } from 'npm:@supabase/supabase-js@2.114.0';

const supabaseUrl = Deno.env.get('SUPABASE_URL') || '';
const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
const enabled = Deno.env.get('EXEC_ASSISTANT_VIEWERS_ENABLED') === 'true';
const allowedOrigins = new Set((Deno.env.get('EXEC_ASSISTANT_ALLOWED_ORIGIN') || '')
  .split(',').map((origin) => origin.trim()).filter(Boolean));

const cors = {
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Vary': 'Origin',
};

const MAX_FINDINGS = 10;

// Extracts and verifies the caller's email from a real Supabase Auth access token, minted by the
// one-time-code sign-in the artifact's access gate now requires (2026-12-29 security fix) — NEVER
// trusts a client-supplied `email` string for this anymore (hand-kept copy of the same helper in
// executive-assistant-get-dashboard — Edge Functions here only import from inside their own
// directory, see that file's own comment on this).
type SupabaseAdminClient = ReturnType<typeof createClient>;
async function getVerifiedEmailFromJwt(req: Request, admin: SupabaseAdminClient): Promise<string | null> {
  const authHeader = req.headers.get('Authorization') || '';
  const token = authHeader.replace(/^Bearer\s+/i, '').trim();
  if (!token) return null;
  const { data, error } = await admin.auth.getUser(token);
  if (error || !data?.user?.email) return null;
  return data.user.email.toLowerCase();
}

Deno.serve(async (req) => {
  const origin = req.headers.get('Origin');
  const response = (body: Record<string, unknown>, status = 200): Response => new Response(JSON.stringify(body), {
    status,
    headers: {
      ...cors,
      ...(origin && allowedOrigins.has(origin) ? { 'Access-Control-Allow-Origin': origin } : {}),
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
    },
  });
  if (origin && allowedOrigins.size > 0 && !allowedOrigins.has(origin)) {
    return response({ error: 'Origin not allowed.' }, 403);
  }
  if (req.method === 'OPTIONS') return response({ ok: true });
  if (req.method !== 'POST') return response({ error: 'Method not allowed.' }, 405);
  if (!enabled || !supabaseUrl || !serviceKey) return response({ error: 'Not enabled.' }, 503);

  const admin = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });

  const email = await getVerifiedEmailFromJwt(req, admin);
  if (!email) return response({ error: 'Not authorized.' }, 401);
  const { data: viewer, error: viewerError } = await admin.from('executive_assistant_viewers')
    .select('email').ilike('email', email).maybeSingle();
  if (viewerError) return response({ error: 'Lookup failed.' }, 500);
  if (!viewer) return response({ error: 'Not authorized.' }, 403);

  const { data: findings, error: findingsError } = await admin.from('executive_assistant_findings')
    .select('finding_text, severity, created_at')
    .order('created_at', { ascending: false })
    .limit(MAX_FINDINGS);
  if (findingsError) return response({ error: 'Findings lookup failed.' }, 500);

  return response({ findings: findings || [] });
});
