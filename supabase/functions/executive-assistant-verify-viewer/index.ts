// KMS Executive Assistant — STEP 1 of sign-in, for the standalone artifact/app, NOT for KMS
// itself (no KMS screen calls this). Checks the typed email against
// public.executive_assistant_viewers BEFORE the artifact sends a one-time code to it — this is
// deliberately not proof the caller owns that inbox by itself, only a cheap pre-check so a
// one-time-code email is never sent to (or an Auth user created for) an address that was never
// going to be allowed in anyway.
//
// 2026-12-29 security fix: this used to be the ENTIRE login check — anyone who merely typed a
// known allowed email, with no proof they owned that inbox, got full access to real KMS revenue/
// client data. Real identity verification now happens right after this call: on {allowed:true},
// the artifact calls Supabase Auth's own OTP endpoints directly (`/auth/v1/otp` then
// `/auth/v1/verify`) to send and check a 6-digit code against that real inbox, and every other
// executive-assistant-* function now requires the resulting Supabase Auth access token (verified
// server-side via getUser) instead of trusting a client-supplied email string. This function's own
// job is unchanged — it still only ever reads the one allow-list table below.
//
// Deploy with JWT verification DISABLED (--no-verify-jwt): unlike every other Edge Function in
// this repo, there is no logged-in KMS user, so a Supabase Auth bearer token is never present.
// The anon key (public in any client, including this artifact) is the only thing sent as
// Authorization — do not rely on it for authorization, only the allow-list lookup below does that.
//
// Only ever reads this one allow-list table with the service-role key — never any other KMS
// table — so this function cannot be a path to any other KMS data.
import { createClient } from 'npm:@supabase/supabase-js@2.114.0';

const supabaseUrl = Deno.env.get('SUPABASE_URL') || '';
const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
const enabled = Deno.env.get('EXEC_ASSISTANT_VIEWERS_ENABLED') === 'true';
// Separate allow-list from every other Edge Function's origins on purpose: this one is called
// from a published Claude artifact page, not from the KMS frontend itself. The exact Origin a
// published artifact sends isn't confirmed yet — set EXEC_ASSISTANT_ALLOWED_ORIGIN once deployed,
// after checking the real Origin header in a test request (e.g. via the Network tab).
const allowedOrigins = new Set((Deno.env.get('EXEC_ASSISTANT_ALLOWED_ORIGIN') || '')
  .split(',').map((origin) => origin.trim()).filter(Boolean));

const cors = {
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Vary': 'Origin',
};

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

  let input: { email?: string };
  try { input = await req.json(); } catch { return response({ error: 'Invalid request.' }, 400); }
  const email = (input?.email || '').trim().toLowerCase();
  if (!email || email.length > 320 || !email.includes('@')) {
    return response({ error: 'Invalid email.' }, 400);
  }

  const admin = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = await admin.from('executive_assistant_viewers')
    .select('email').ilike('email', email).maybeSingle();
  if (error) return response({ error: 'Lookup failed.' }, 500);

  return response({ allowed: !!data });
});
