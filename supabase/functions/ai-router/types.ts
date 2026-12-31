// Shared types for every provider adapter under ./providers/, and for the Phase 2 Task Registry
// (taskRegistry.ts) / runner (taskRunner.ts). Still no rotation/cooldown state or usage logging
// (Phases 3-4) — see index.ts's header comment.

// 'openrouter2' added 2026-12-24: a second OpenRouter model configured as a 4th fallback slot,
// reusing the same OPENROUTER_API_KEY but a DIFFERENT model (OPENROUTER_MODEL_2) — see
// dispatch.ts's OPENROUTER2_CONFIG. Not a new vendor/account: the owner's free OpenRouter model
// (OPENROUTER_MODEL) kept hitting a 429 shared across every OpenRouter user of that specific free
// model upstream, even when her own account had quota left — a different model id draws from a
// separate upstream pool, so it isn't correlated with the first one's rate limit.
//
// 'openrouter3' added 2026-12-31: a 5th fallback slot, same OPENROUTER_API_KEY, model
// OPENROUTER_MODEL_3 — same reasoning as openrouter2 above, added after a real incident
// (2026-12-31) where groq/gemini/openrouter/openrouter2 were ALL simultaneously in cooldown and
// the STRUCTURE stage failed outright. Owner set OPENROUTER_MODEL_3 to OpenRouter's own
// "openrouter/free" Free Models Router, which itself rotates across whichever free model is
// currently available rather than naming one fixed model — intended to sidestep a single
// model's shared-upstream cooldown rather than just add one more fixed candidate.
export type AiProvider = 'gemini' | 'groq' | 'openrouter' | 'openrouter2' | 'openrouter3';

export interface AiCallInput {
  prompt: string;
  systemPrompt?: string;
  // Per-stage cap from the Task Registry (undefined for the Phase 1 PHASE1_TEST_* path, which
  // has no registry entry to read one from). Each adapter sends this under whichever field name
  // its own API expects.
  maxOutputTokens?: number;
}

// Raw rate-limit-related response headers, surfaced exactly as the provider returned them — no
// parsing, unit conversion, or interpretation here. Names and shapes differ by provider:
//  - Groq sends all six on every response (not just 429s), split into requests vs tokens, with
//    reset values as DURATION strings ("2m59.56s", "14h12m"), not absolute timestamps.
//  - OpenRouter sends only Limit/Remaining/Reset, and only on an already-rate-limited response —
//    a successful call carries no rate-limit headers at all.
//  - Gemini's REST API does not document per-request rate-limit headers; only `retryAfter` (a
//    generic, widely-used HTTP convention) is opportunistically captured there.
// Turning these into a concrete rate_limited_until timestamp is the Phase 3 router's job, once
// ai_provider_state exists to record it against — per the confirmed policy, provider-reported
// state is the source of truth for availability; this repo's own usage counting is observability
// only, never itself the gate.
export interface RateLimitHeaders {
  limitRequests?: string;
  remainingRequests?: string;
  resetRequests?: string;
  limitTokens?: string;
  remainingTokens?: string;
  resetTokens?: string;
  retryAfter?: string;
}

export interface AiCallSuccess {
  text: string;
  provider: AiProvider;
  model: string;
  rateLimitHeaders?: RateLimitHeaders;
  // Phase 3: token counts, when the provider's response includes them, for ai_usage. Groq/
  // OpenRouter read these from the OpenAI-compatible `usage` object; Gemini from its own
  // `usageMetadata`. thoughtsTokens is Gemini-only (usageMetadata.thoughtsTokenCount) — captured as
  // its own field specifically to observe whether Gemini's thinking tokens eat into
  // maxOutputTokens, the unverified risk flagged at the end of Phase 2 (this sandbox's network
  // egress proxy blocked a direct read of Google's docs on this).
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
  thoughtsTokens?: number;
}

export type AiErrorKind = 'rate_limit' | 'error';
// Best-effort classification, kept alongside the raw headers above (not a replacement for them):
// useful only where a provider's own response actually identifies which limit was hit (e.g. Groq's
// remaining-requests vs remaining-tokens headers hitting zero). 'unknown' is the honest answer when
// nothing in the response says which limit fired — never guess 'rpm' as a default; a wrong guess
// here means the Phase 3 router either retries too soon against a still-exhausted daily quota, or
// waits a full day against a limit that would have reset in a minute. Prefer a provider-specific
// field over this whenever one exists (see AiProviderError.limitSource for OpenRouter).
export type AiRateLimitReason = 'rpm' | 'rpd' | 'tpm' | 'unknown';

export class AiProviderError extends Error {
  kind: AiErrorKind;
  reason?: AiRateLimitReason;
  statusCode?: number;
  rateLimitHeaders?: RateLimitHeaders;
  // OpenRouter-specific: its 429 body's `limit_source` (e.g. "upstream_provider_shared_pool")
  // distinguishes a shared-pool limit (often clears in seconds, safe to retry soon) from the
  // account's own daily cap (won't clear until the provider's reset) — a more specific signal than
  // the generic rpm/rpd/tpm taxonomy above, so it's kept as its own field rather than forced into
  // `reason`.
  limitSource?: string;

  constructor(
    kind: AiErrorKind,
    message: string,
    opts?: { reason?: AiRateLimitReason; statusCode?: number; rateLimitHeaders?: RateLimitHeaders; limitSource?: string }
  ) {
    super(message);
    this.kind = kind;
    this.reason = opts?.reason;
    this.statusCode = opts?.statusCode;
    this.rateLimitHeaders = opts?.rateLimitHeaders;
    this.limitSource = opts?.limitSource;
  }
}
