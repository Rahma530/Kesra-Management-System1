import { describe, expect, it } from 'vitest';
import { buildAnalyzeInput, validateAnalyzeOutput, validateCampaignSummaryPayload } from './taskRegistry';

// Ported from scripts/checkCampaignSummaryWorkItems.ts, as part of the project's
// testing-strategy plan. Covers CAMPAIGN_SUMMARY's optional work_items batch: passthrough when
// absent, verbatim round-trip through buildAnalyzeInput, id-complete + original-order
// reconciliation of the model's rephrase (missing ids falling back to their exact original text),
// per-item number fidelity (a rephrase must never silently drop or invent a number), the banned
// trailing-count "مرات"/"times" phrasing guard, and payload-level cap/shape/uniqueness validation.

const basePayload = {
  period_current: '2026-10',
  period_previous: '2026-09',
  metrics: [{ service: 'media_buying', metric: 'roas', current_value: 3.2, previous_value: 2.8, unit: 'x' }],
};

describe('CAMPAIGN_SUMMARY work_items — absent field', () => {
  it('behaves exactly as before this field existed when no work_items is given', () => {
    const result = validateCampaignSummaryPayload(basePayload);
    expect('work_items' in result).toBe(false);
    const input = buildAnalyzeInput(result) as Record<string, unknown>;
    expect('work_items' in input).toBe(false);
    const output = validateAnalyzeOutput({ findings: ['x'], recommendations: [] }, 'brief', input);
    expect(output.ok).toBe(true);
    expect('work_items' in (output as { ok: true; value: Record<string, unknown> }).value).toBe(false);
  });
});

const workItems = [
  { id: 'a', employee: 'Sara', text: 'Finished the onboarding deck for the client.' },
  { id: 'b', employee: 'Omar', text: 'Published 3 social posts and replied to comments.' },
  { id: 'c', employee: 'Sara', text: 'Fixed a tracking pixel issue on the landing page.' },
];

describe('CAMPAIGN_SUMMARY work_items — normal batch round-trip', () => {
  it('passes ids and text through verbatim via buildAnalyzeInput', () => {
    const result = validateCampaignSummaryPayload({ ...basePayload, work_items: workItems });
    expect(result.work_items).toHaveLength(3);
    const input = buildAnalyzeInput(result) as { work_items: typeof workItems };
    expect(input.work_items).toHaveLength(3);
    expect(input.work_items[0].text).toBe(workItems[0].text);
  });
});

describe('CAMPAIGN_SUMMARY work_items — reconciliation', () => {
  it('a dropped item falls back to its original text, never deleted or left blank', () => {
    const result = validateCampaignSummaryPayload({ ...basePayload, work_items: workItems });
    const input = buildAnalyzeInput(result);
    const modelOutput = {
      summary: 'All good.',
      by_service: [{ service: 'media_buying', text: 'ROAS improved.' }],
      recommendations: [],
      // "b" is missing entirely — simulates the model dropping an item.
      work_items: [
        { id: 'a', text: 'أنهت سارة تصميم ملف التعريف للعميل.' },
        { id: 'c', text: 'عالجت سارة مشكلة في بكسل التتبع على صفحة الهبوط.' },
      ],
    };
    const validation = validateAnalyzeOutput(modelOutput, 'detailed', input);
    expect(validation.ok).toBe(true);
    const value = (validation as { ok: true; value: { work_items: { id: string; text: string }[] } }).value;
    expect(value.work_items).toHaveLength(3);
    const byId = new Map(value.work_items.map((w) => [w.id, w.text]));
    expect(byId.get('a')).toBe('أنهت سارة تصميم ملف التعريف للعميل.');
    expect(byId.get('b')).toBe(workItems[1].text);
    expect(byId.get('c')).toBe('عالجت سارة مشكلة في بكسل التتبع على صفحة الهبوط.');
  });

  it('returns work_items in the original input order, never the model\'s reordered output', () => {
    const result = validateCampaignSummaryPayload({ ...basePayload, work_items: workItems });
    const input = buildAnalyzeInput(result);
    const modelOutput = {
      findings: ['x'],
      recommendations: [],
      work_items: [
        { id: 'c', text: 'rephrased c' },
        { id: 'a', text: 'rephrased a' },
        { id: 'b', text: 'rephrased b' },
      ],
    };
    const validation = validateAnalyzeOutput(modelOutput, 'brief', input);
    expect(validation.ok).toBe(true);
    const value = (validation as { ok: true; value: { work_items: { id: string; text: string }[] } }).value;
    expect(value.work_items.map((w) => w.id)).toEqual(['a', 'b', 'c']);
  });

  it('keeps a legitimately shortened rephrase of a long item — only a missing id triggers fallback, not length', () => {
    const longText = 'بند طويل جدا. '.repeat(50);
    const result = validateCampaignSummaryPayload({ ...basePayload, work_items: [{ id: 'z', text: longText }] });
    const input = buildAnalyzeInput(result);
    const validation = validateAnalyzeOutput(
      { findings: [], recommendations: [], work_items: [{ id: 'z', text: 'إعادة صياغة أقصر لنفس البند.' }] },
      'brief',
      input
    );
    expect(validation.ok).toBe(true);
    const value = (validation as { ok: true; value: { work_items: { id: string; text: string }[] } }).value;
    expect(value.work_items[0].text).toBe('إعادة صياغة أقصر لنفس البند.');
  });
});

describe('CAMPAIGN_SUMMARY work_items — per-item number fidelity', () => {
  // Reported bug: a merged "Group similar entries" line like "تم نشر 5 ستوري" coming back from
  // AI Summary's rephrase as a generic sentence with the "5" silently gone. Checked per item,
  // independent of every other item in the batch.
  it('falls back to original text when a rephrase drops or invents a number', () => {
    const items = [
      { id: 'dropped', text: 'تم نشر 5 ستوري.' },
      { id: 'invented', text: 'أنهى العمل على الحملة.' },
      { id: 'reworded-kept', text: 'تم نشر 5 ستوري.' },
      { id: 'no-numbers', text: 'راجع المحتوى مع العميل.' },
    ];
    const result = validateCampaignSummaryPayload({ ...basePayload, work_items: items });
    const input = buildAnalyzeInput(result);
    const validation = validateAnalyzeOutput(
      {
        findings: [],
        recommendations: [],
        work_items: [
          { id: 'dropped', text: 'تم نشر ستوري.' }, // the "5" vanished — must fall back to original
          { id: 'invented', text: 'أنهى العمل على 3 حملات.' }, // "3" invented, wasn't in the original — must fall back
          { id: 'reworded-kept', text: 'نشرت 5 ستوريز على مدار الفترة.' }, // same number, different wording — must be kept
          { id: 'no-numbers', text: 'تمت مراجعة المحتوى مع العميل.' }, // no numbers either side — must be kept
        ],
      },
      'brief',
      input
    );
    expect(validation.ok).toBe(true);
    const byId = new Map(
      (validation as { ok: true; value: { work_items: { id: string; text: string }[] } }).value.work_items.map((w) => [w.id, w.text])
    );
    expect(byId.get('dropped')).toBe('تم نشر 5 ستوري.');
    expect(byId.get('invented')).toBe('أنهى العمل على الحملة.');
    expect(byId.get('reworded-kept')).toBe('نشرت 5 ستوريز على مدار الفترة.');
    expect(byId.get('no-numbers')).toBe('تمت مراجعة المحتوى مع العميل.');
  });

  // A merged "Group similar entries" line rephrased into "تم نشر ستوري 5 مرات" keeps the exact
  // same numeric-token set ({5} on both sides), so the number-fidelity check alone would accept
  // it — this guards the already-banned "مرات" wording from reappearing through this stage's own
  // rephrase pass, even after WORK_ITEM_GROUP's own output (which never contains it) was merged
  // correctly.
  it('falls back when a rephrase reintroduces the banned "مرات"/"times" trailing-count phrasing', () => {
    const items = [
      { id: 'banned-reintroduced', text: 'تم نشر 5 ستوري.' },
      { id: 'banned-already-present', text: 'تم نشر ستوري 5 مرات.' }, // already banned going in — not a new regression
      { id: 'clean-rephrase-kept', text: 'تم نشر 5 ستوري.' },
    ];
    const result = validateCampaignSummaryPayload({ ...basePayload, work_items: items });
    const input = buildAnalyzeInput(result);
    const validation = validateAnalyzeOutput(
      {
        findings: [],
        recommendations: [],
        work_items: [
          { id: 'banned-reintroduced', text: 'تم نشر ستوري 5 مرات.' }, // same number, reintroduces banned phrasing — must fall back
          { id: 'banned-already-present', text: 'نشر ستوري 5 مرات في الفترة.' }, // banned phrasing was already in the original — may be kept
          { id: 'clean-rephrase-kept', text: 'نشرت 5 ستوريز بنجاح.' }, // same number, no banned phrasing — must be kept
        ],
      },
      'brief',
      input
    );
    expect(validation.ok).toBe(true);
    const byId = new Map(
      (validation as { ok: true; value: { work_items: { id: string; text: string }[] } }).value.work_items.map((w) => [w.id, w.text])
    );
    expect(byId.get('banned-reintroduced')).toBe('تم نشر 5 ستوري.');
    expect(byId.get('clean-rephrase-kept')).toBe('نشرت 5 ستوريز بنجاح.');
  });
});

describe('validateCampaignSummaryPayload — cap, shape, and uniqueness', () => {
  it('rejects an empty work_items array (omit the field instead)', () => {
    expect(() => validateCampaignSummaryPayload({ ...basePayload, work_items: [] })).toThrow();
  });

  it('rejects an oversized work_items batch (caller must batch into smaller calls)', () => {
    expect(() =>
      validateCampaignSummaryPayload({
        ...basePayload,
        work_items: Array.from({ length: 31 }, (_, i) => ({ id: String(i), text: 'x' })),
      })
    ).toThrow();
  });

  it('rejects duplicate work_items ids within one batch', () => {
    expect(() =>
      validateCampaignSummaryPayload({ ...basePayload, work_items: [{ id: 'a', text: 'x' }, { id: 'a', text: 'y' }] })
    ).toThrow();
  });

  it('rejects an unknown field inside a work_items entry', () => {
    expect(() =>
      validateCampaignSummaryPayload({ ...basePayload, work_items: [{ id: 'a', text: 'x', unexpected: 'y' } as never] })
    ).toThrow();
  });
});
