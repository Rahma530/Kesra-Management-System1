import { describe, expect, it } from 'vitest';
import { TASK_REGISTRY, validateWorkItemGroupPayload } from './taskRegistry';

// Ported from scripts/checkWorkItemGrouping.ts, as part of the project's testing-strategy plan
// (migrating the manual scripts/check*.ts convention onto an automated, CI-enforceable test
// runner — see src/lib/renewalTeamSizes.test.ts for the first module ported this way, and
// vitest.config.ts's include comment for why a supabase/functions/** module runs fine under
// Node/Vitest). WORK_ITEM_GROUP never trusts the model's stated count, employee match, or ids —
// every merge is independently re-verified and any failure degrades to untouched singletons.
//
// validateWorkItemGroupOutput isn't exported (same convention as validateAnalyzeOutput's private
// validateBriefAnalyzeOutput/validateDetailedAnalyzeOutput — only the dispatcher is public), so
// this exercises it the same way the real runner does: through the registry's own
// buildInitialInput + the task definition's stage[0].validateOutput, imported together.

const validateOutput = TASK_REGISTRY.WORK_ITEM_GROUP.stages[0].validateOutput!;

type GroupResult = { groups: { ids: string[]; text: string }[] };

const items = [
  { id: 'a', employee: 'Sara', text: 'نشرت ستوري' },
  { id: 'b', employee: 'Sara', text: 'تم نشر story' },
  { id: 'c', employee: 'Sara', text: 'نشرت ستوري جديدة' },
  { id: 'd', employee: 'Omar', text: 'نشرت ستوري' },
  { id: 'e', employee: 'Sara', text: 'راجعت تقرير الأداء الأسبوعي' },
];
const input = validateWorkItemGroupPayload({ items });

describe('WORK_ITEM_GROUP validateOutput — accepted merges', () => {
  it('accepts and merges a clean, correctly-counted 3-item group, leaving lookalike/unrelated lines as untouched singletons', () => {
    const modelOutput = [{ ids: ['a', 'b', 'c'], text: 'نشرت 3 ستوريز' }];
    const validation = validateOutput(modelOutput, 'brief', input);
    expect(validation.ok).toBe(true);
    const groups = (validation.value as GroupResult).groups;

    const merged = groups.find((g) => g.ids.length > 1);
    expect(merged?.ids.slice().sort()).toEqual(['a', 'b', 'c']);
    expect(merged?.text).toBe('نشرت 3 ستوريز');

    const singleton = (id: string) => groups.find((g) => g.ids.length === 1 && g.ids[0] === id);
    // Omar's lookalike line and Sara's unrelated line must stay their own untouched singletons.
    expect(singleton('d')?.text).toBe(items[3].text);
    expect(singleton('e')?.text).toBe(items[4].text);

    expect(groups.reduce((sum, g) => sum + g.ids.length, 0)).toBe(items.length);
  });

  it('accepts the correct shape (count placed next to the noun, no banned trailing words)', () => {
    const modelOutput = [{ ids: ['a', 'b', 'c'], text: 'نشرت 3 ستوري' }];
    const validation = validateOutput(modelOutput, 'brief', input);
    expect(validation.ok).toBe(true);
    const groups = (validation.value as GroupResult).groups;
    expect(groups.some((g) => g.ids.length === 3)).toBe(true);
  });
});

describe('WORK_ITEM_GROUP validateOutput — discarded groups degrade to singletons, never fail the whole stage', () => {
  it('discards a group whose stated count does not match its real size, falling back to original text', () => {
    const modelOutput = [{ ids: ['a', 'b', 'c'], text: 'نشرت 5 ستوريز' }]; // 3 ids, claims 5
    const validation = validateOutput(modelOutput, 'brief', input);
    expect(validation.ok).toBe(true);
    const groups = (validation.value as GroupResult).groups;
    expect(groups.some((g) => g.ids.length > 1)).toBe(false);
    const a = groups.find((g) => g.ids[0] === 'a');
    expect(a?.text).toBe(items[0].text);
  });

  it('discards a group that mixes two different employees, regardless of a plausible-looking count', () => {
    const modelOutput = [{ ids: ['a', 'd'], text: 'نشرا ستوريين' }];
    const validation = validateOutput(modelOutput, 'brief', input);
    expect(validation.ok).toBe(true);
    const groups = (validation.value as GroupResult).groups;
    expect(groups.some((g) => g.ids.length > 1)).toBe(false);
  });

  it('rejects a phrase mentioning any extra number beyond the one required count', () => {
    const modelOutput = [{ ids: ['a', 'b'], text: 'نشرت 2 ستوريز يوم 5' }]; // two numbers: 2 and 5
    const validation = validateOutput(modelOutput, 'brief', input);
    expect(validation.ok).toBe(true);
    const groups = (validation.value as GroupResult).groups;
    expect(groups.some((g) => g.ids.length > 1)).toBe(false);
  });

  it('discards a group phrased with a banned trailing-count clause ("3 مرات" / "3 times"), even with a correct count', () => {
    const arabicTrailing = validateOutput([{ ids: ['a', 'b', 'c'], text: 'نشرت ستوري 3 مرات' }], 'brief', input);
    expect(arabicTrailing.ok).toBe(true);
    expect((arabicTrailing.value as GroupResult).groups.some((g) => g.ids.length > 1)).toBe(false);

    const englishTrailing = validateOutput([{ ids: ['a', 'b', 'c'], text: 'posted a story 3 times' }], 'brief', input);
    expect(englishTrailing.ok).toBe(true);
    expect((englishTrailing.value as GroupResult).groups.some((g) => g.ids.length > 1)).toBe(false);
  });
});

describe('WORK_ITEM_GROUP validateOutput — id integrity across groups', () => {
  it('invalidates a group with an invented id, and keeps only the first valid claim on a reused id — nothing double-counted', () => {
    const modelOutput = [
      { ids: ['a', 'b'], text: 'نشرت 2 ستوريز' },
      { ids: ['b', 'c'], text: 'نشرت 2 ستوريز' }, // 'b' already used above
      { ids: ['z', 'c'], text: 'نشرت 2 ستوريز' }, // 'z' does not exist
    ];
    const validation = validateOutput(modelOutput, 'brief', input);
    expect(validation.ok).toBe(true);
    const groups = (validation.value as GroupResult).groups;
    const merged = groups.filter((g) => g.ids.length > 1);
    expect(merged.length).toBe(1);
    expect(merged[0].ids.slice().sort()).toEqual(['a', 'b']);
    expect(groups.reduce((sum, g) => sum + g.ids.length, 0)).toBe(items.length);
  });
});

describe('WORK_ITEM_GROUP validateOutput — malformed model output', () => {
  it('degrades completely malformed/non-array output to one untouched singleton per input item', () => {
    for (const malformed of [null, 'not json', { not: 'an array' }, []]) {
      const validation = validateOutput(malformed, 'brief', input);
      expect(validation.ok).toBe(true);
      const groups = (validation.value as GroupResult).groups;
      expect(groups.length).toBe(items.length);
      expect(groups.every((g) => g.ids.length === 1)).toBe(true);
    }
  });
});

describe('WORK_ITEM_GROUP validateOutput — employeeKey collision (root-cause regression, 2026-11-05)', () => {
  it('never merges two different real employees who share the same display name — keys off employeeKey, not the name', () => {
    const collisionItems = [
      { id: 'f', employee: 'محمد', employeeKey: 'user-social-media-agent', text: 'نشرت ستوري' },
      { id: 'g', employee: 'محمد', employeeKey: 'user-social-media-agent', text: 'تم نشر story' },
      { id: 'h', employee: 'محمد', employeeKey: 'user-marketing-manager', text: 'نشرت ستوري' }, // same name, DIFFERENT real person
    ];
    const collisionInput = validateWorkItemGroupPayload({ items: collisionItems });

    const modelOutput = [{ ids: ['f', 'g', 'h'], text: 'نشر 3 ستوريز' }]; // model wrongly thinks all 3 are "محمد"
    const validation = validateOutput(modelOutput, 'brief', collisionInput);
    expect(validation.ok).toBe(true);
    expect((validation.value as GroupResult).groups.some((g) => g.ids.length > 1)).toBe(false);

    // The two genuinely same-person items (same employeeKey) must still merge normally.
    const retryOutput = [{ ids: ['f', 'g'], text: 'نشر 2 ستوري' }];
    const retryValidation = validateOutput(retryOutput, 'brief', collisionInput);
    const retryGroups = (retryValidation.value as GroupResult).groups;
    expect(retryGroups.some((g) => g.ids.length === 2 && g.ids.slice().sort().join(',') === 'f,g')).toBe(true);
  });
});

describe('validateWorkItemGroupPayload() — payload-level validation', () => {
  // Mirrors CAMPAIGN_SUMMARY's own work_items regressions in checkCampaignSummaryWorkItems.ts.

  it('rejects an empty items array', () => {
    expect(() => validateWorkItemGroupPayload({ items: [] })).toThrow();
  });

  it('rejects an oversized items batch (>60)', () => {
    expect(() =>
      validateWorkItemGroupPayload({ items: Array.from({ length: 61 }, (_, i) => ({ id: String(i), text: 'x' })) })
    ).toThrow();
  });

  it('rejects duplicate item ids', () => {
    expect(() =>
      validateWorkItemGroupPayload({
        items: [
          { id: 'a', text: 'x' },
          { id: 'a', text: 'y' },
        ],
      })
    ).toThrow();
  });

  it('rejects an unknown field inside an item', () => {
    expect(() => validateWorkItemGroupPayload({ items: [{ id: 'a', text: 'x', unexpected: 'y' }] })).toThrow();
  });
});
