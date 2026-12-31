// Shared provider dispatch — the one place that maps an AiProvider name to its adapter call.
// Used by both index.ts's Phase 1 PHASE1_TEST_* path and taskRunner.ts's Task Registry path, so
// neither duplicates the Groq/OpenRouter config or the gemini/groq/openrouter branch.
import { AiCallInput, AiCallSuccess, AiProvider } from '../types.ts';
import { callGemini } from './gemini.ts';
import { callOpenAiCompatible, OpenAiCompatibleConfig } from './openaiCompatible.ts';

const GROQ_CONFIG: OpenAiCompatibleConfig = {
  provider: 'groq',
  baseUrl: 'https://api.groq.com/openai/v1/chat/completions',
  apiKeyEnvVar: 'GROQ_API_KEY',
  modelEnvVar: 'GROQ_MODEL',
};

const OPENROUTER_CONFIG: OpenAiCompatibleConfig = {
  provider: 'openrouter',
  baseUrl: 'https://openrouter.ai/api/v1/chat/completions',
  apiKeyEnvVar: 'OPENROUTER_API_KEY',
  modelEnvVar: 'OPENROUTER_MODEL',
};

// 2026-12-24 addition: a 4th fallback slot — same OpenRouter account/key as OPENROUTER_CONFIG
// above, but a DIFFERENT model (OPENROUTER_MODEL_2). Added specifically so a stage doesn't run out
// of candidates when OPENROUTER_MODEL's free tier gets rate-limited (owner-observed: OpenRouter's
// free models are rate-limited per-model upstream, shared across every OpenRouter user of that
// model — not just per-account — so this is a real, independent buffer, not a duplicate of the
// same limit). Set OPENROUTER_MODEL_2 to a different OpenRouter model id (ideally a paid/
// low-cost one, which isn't subject to the free tier's shared-pool throttling at all) — same
// required-env-var fail-closed behavior as every other model slot (see openaiCompatible.ts's
// header comment).
const OPENROUTER2_CONFIG: OpenAiCompatibleConfig = {
  provider: 'openrouter2',
  baseUrl: 'https://openrouter.ai/api/v1/chat/completions',
  apiKeyEnvVar: 'OPENROUTER_API_KEY',
  modelEnvVar: 'OPENROUTER_MODEL_2',
};

// 2026-12-31 addition: a 5th fallback slot — same OpenRouter account/key, OPENROUTER_MODEL_3.
// Added after groq/gemini/openrouter/openrouter2 were all simultaneously in cooldown at once (the
// STRUCTURE stage failed outright that day). The owner set OPENROUTER_MODEL_3 to OpenRouter's own
// "openrouter/free" Free Models Router, which itself picks whichever free model currently has
// capacity rather than naming one fixed model — same required-env-var fail-closed behavior as
// every other model slot (see openaiCompatible.ts's header comment).
const OPENROUTER3_CONFIG: OpenAiCompatibleConfig = {
  provider: 'openrouter3',
  baseUrl: 'https://openrouter.ai/api/v1/chat/completions',
  apiKeyEnvVar: 'OPENROUTER_API_KEY',
  modelEnvVar: 'OPENROUTER_MODEL_3',
};

export function callProvider(provider: AiProvider, input: AiCallInput): Promise<AiCallSuccess> {
  if (provider === 'gemini') return callGemini(input);
  if (provider === 'groq') return callOpenAiCompatible(GROQ_CONFIG, input);
  if (provider === 'openrouter2') return callOpenAiCompatible(OPENROUTER2_CONFIG, input);
  if (provider === 'openrouter3') return callOpenAiCompatible(OPENROUTER3_CONFIG, input);
  return callOpenAiCompatible(OPENROUTER_CONFIG, input);
}

// Phase 3: the router needs to know which model a provider is actually configured to use BEFORE
// calling it, to build the 'provider:model' key checked against ai_provider_state (see
// ../providers/cooldown.ts) — something no adapter exposed on its own until now. This simply
// re-reads the same env var each adapter already reads for itself (GEMINI_MODEL/GROQ_MODEL/
// OPENROUTER_MODEL) — a small, acceptable duplication rather than restructuring every adapter to
// also export its own model getter. Returns '' when the env var is unset, same as each adapter's
// own read; callProvider still throws its own clear "not configured" error in that case.
export function resolveProviderModel(provider: AiProvider): string {
  if (provider === 'gemini') return Deno.env.get('GEMINI_MODEL') || '';
  if (provider === 'groq') return Deno.env.get('GROQ_MODEL') || '';
  if (provider === 'openrouter2') return Deno.env.get('OPENROUTER_MODEL_2') || '';
  if (provider === 'openrouter3') return Deno.env.get('OPENROUTER_MODEL_3') || '';
  return Deno.env.get('OPENROUTER_MODEL') || '';
}
