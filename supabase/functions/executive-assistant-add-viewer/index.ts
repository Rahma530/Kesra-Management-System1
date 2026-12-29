// KMS Executive Assistant — lets an already-allowed viewer add another one, self-service, from
// the artifact's own "إضافة" control. No special admin secret exists for this on purpose: the
// person who owns this feature deliberately chose that adding someone should only require that
// the requester is themselves already on the allow-list — nothing more, no one else (her
// included — she is intentionally never seeded onto this list, see the migration this table
// comes from) can add anyone, since requester_email must already pass the same lookup used by
// executive-assistant-verify-viewer.
//
// Same deliberate limits as executive-assistant-verify-viewer: no Supabase Auth JWT (no KMS
// login involved), so deploy with JWT verification DISABLED (--no-verify-jwt); requester_email is
// a claimed string, not a proven identity (no one-time code); only ever touches the one
// executive_assistant_viewers allow-list table, nothing else in KMS.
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

function isValidEmail(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 320 && value.includes('@');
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

  let input: { requesterEmail?: string; newEmail?: string };
  try { input = await req.json(); } catch { return response({ error: 'Invalid request.' }, 400); }
  const requesterEmail = (input?.requesterEmail || '').trim().toLowerCase();
  const newEmail = (input?.newEmail || '').trim().toLowerCase();
  if (!isValidEmail(requesterEmail) || !isValidEmail(newEmail)) {
    return response({ error: 'Invalid email.' }, 400);
  }

  const admin = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });

  // The one real check: the requester must already be on the allow-list themselves.
  const { data: requesterRow, error: requesterError } = await admin.from('executive_assistant_viewers')
    .select('email').ilike('email', requesterEmail).maybeSingle();
  if (requesterError) return response({ error: 'Lookup failed.' }, 500);
  if (!requesterRow) return response({ error: 'Not authorized to add viewers.' }, 403);

  const { error: insertError } = await admin.from('executive_assistant_viewers')
    .insert({ email: newEmail })
    .select('email')
    .maybeSingle();
  // A unique-violation (already on the list) is not an error from the caller's point of view.
  if (insertError && insertError.code !== '23505') {
    return response({ error: 'Could not add viewer.' }, 500);
  }

  return response({ added: true });
});
