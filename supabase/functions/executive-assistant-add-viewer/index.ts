// KMS Executive Assistant — lets an already-allowed viewer add another one, self-service, from
// the artifact's own "إضافة" control. No special admin secret exists for this on purpose: the
// person who owns this feature deliberately chose that adding someone should only require that
// the requester is themselves already on the allow-list — nothing more, no one else (her
// included — she is intentionally never seeded onto this list, see the migration this table
// comes from) can add anyone, since the requester's email must already pass the same lookup used
// by executive-assistant-verify-viewer.
//
// 2026-12-29 security fix: the requester's identity now comes from a real Supabase Auth access
// token (minted by the artifact's one-time-code sign-in — see executive-assistant-verify-viewer's
// own comment on the new flow), not a self-reported `requesterEmail` field. Before this, anyone
// who merely typed a known allowed email — with no proof they owned that inbox — could add
// arbitrary new viewers. Still deployed with JWT verification DISABLED (--no-verify-jwt): the
// token is validated manually inside this function (getVerifiedEmailFromJwt below) rather than by
// Supabase's gateway, same approach as every other executive-assistant-* function now takes.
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

// Extracts and verifies the caller's email from a real Supabase Auth access token, minted by the
// one-time-code sign-in the artifact's access gate now requires (2026-12-29 security fix) —
// REPLACES the old client-supplied `requesterEmail` field, which let anyone who merely typed a
// known allowed email add new viewers without proving they owned that inbox (hand-kept copy of
// the same helper in executive-assistant-get-dashboard — Edge Functions here only import from
// inside their own directory, see that file's own comment on this).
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

  let input: { newEmail?: string };
  try { input = await req.json(); } catch { return response({ error: 'Invalid request.' }, 400); }
  const newEmail = (input?.newEmail || '').trim().toLowerCase();
  if (!isValidEmail(newEmail)) {
    return response({ error: 'Invalid email.' }, 400);
  }

  const admin = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });

  // The one real check: the requester must already be on the allow-list themselves — their
  // identity now comes from a verified JWT, not a self-reported field.
  const requesterEmail = await getVerifiedEmailFromJwt(req, admin);
  if (!requesterEmail) return response({ error: 'Not authorized to add viewers.' }, 401);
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
