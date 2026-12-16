import { describe, expect, it } from 'vitest';
import { TASK_REGISTRY, validateReportRewriteOutput, validateReportRewritePayload } from './taskRegistry';

// Ported from scripts/checkReportRewriteTask.ts, as part of the project's testing-strategy plan.
// Covers REPORT_REWRITE: internal version identifiers (report_id/base_version_id/source_hash)
// never reach the AI provider's input, a grounded rewrite is accepted while an invented number
// (Western or Arabic-Indic digits) is rejected, an ISO date's hyphens are never misread as
// negative-number tokens, the Arabic quality rule that drops a percentage's minus sign when the
// direction is already stated in words is not rejected as "invented", and an unknown payload
// field is rejected.

const input = validateReportRewritePayload({
  report_id: 'report-1',
  current_text: 'حقق الفريق 10 نتائج خلال الفترة.',
  creator_note: 'حافظ على الرقم 10.',
  facts: ['النتيجة الموثقة: 10'],
  base_version_id: 'v1',
  source_hash: 'hash1',
  audience: 'client',
});

describe('REPORT_REWRITE — buildInitialInput', () => {
  it('registers REPORT_REWRITE and never sends internal version identifiers to the AI provider', () => {
    expect(TASK_REGISTRY.REPORT_REWRITE).toBeDefined();
    const providerInput = TASK_REGISTRY.REPORT_REWRITE.buildInitialInput(input) as Record<string, unknown>;
    expect('report_id' in providerInput).toBe(false);
    expect('base_version_id' in providerInput).toBe(false);
    expect('source_hash' in providerInput).toBe(false);
  });
});

describe('REPORT_REWRITE — validateReportRewriteOutput grounding', () => {
  it('accepts a grounded rewrite', () => {
    expect(validateReportRewriteOutput({ suggested_text: 'حقق الفريق 10 نتائج موثقة.' }, 'brief', input).ok).toBe(true);
  });

  it('rejects an invented Western-digit number', () => {
    expect(validateReportRewriteOutput({ suggested_text: 'حقق الفريق 999 نتيجة.' }, 'brief', input).ok).toBe(false);
  });

  it('rejects an invented Arabic-Indic-digit number', () => {
    expect(validateReportRewriteOutput({ suggested_text: 'حقق الفريق ٩٩٩ نتيجة.' }, 'brief', input).ok).toBe(false);
  });

  it('tolerates an ISO date and a sign-dropped percentage per the Arabic direction-in-words rule', () => {
    // Regression for a confirmed "Suggest rewrite" failure: a fact string carrying an ISO date
    // (source_date, always YYYY-MM-DD) must not have its hyphens misread as negative-number
    // tokens, and dropping a percentage's minus sign when the direction is already stated in
    // words (ارتفع/انخفض/...) must not be rejected as an "invented" number.
    const groundedDateAndSignInput = validateReportRewritePayload({
      report_id: 'report-2',
      current_text: 'انخفضت تكلفة الاكتساب بنسبة -26.2% بتاريخ 2026-02-15.',
      creator_note: '',
      facts: ['2026-02-15: task evidence — Launch reel; inferred kind: video; status: completed; linked work-log dates: 2026-02-15'],
      base_version_id: 'v2',
      source_hash: 'hash2',
      audience: 'internal',
    });
    expect(
      validateReportRewriteOutput(
        { suggested_text: 'انخفضت تكلفة الاكتساب بنسبة 26.2% بتاريخ 2026-02-15.' },
        'brief',
        groundedDateAndSignInput
      ).ok
    ).toBe(true);
    expect(
      validateReportRewriteOutput(
        { suggested_text: 'انخفضت تكلفة الاكتساب بنسبة 99.9% بتاريخ 2026-02-15.' },
        'brief',
        groundedDateAndSignInput
      ).ok
    ).toBe(false);
  });
});

describe('validateReportRewritePayload', () => {
  it('rejects an unknown payload field', () => {
    expect(() => validateReportRewritePayload({ ...input, unexpected: 'secret' } as never)).toThrow();
  });
});
