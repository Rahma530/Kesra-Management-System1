import { describe, expect, it } from 'vitest';
import { groupBriefFieldSchemas, toBriefFieldDef } from './briefFieldSchemas';
import { BriefFieldSchemaRow } from '../types/database';

function row(overrides: Partial<BriefFieldSchemaRow> = {}): BriefFieldSchemaRow {
  return {
    id: 'r1',
    service_type: 'seo',
    key: 'target_keywords',
    label: 'Target Keywords',
    type: 'text',
    required: false,
    sort_order: 0,
    ...overrides,
  };
}

describe('toBriefFieldDef', () => {
  it('maps every snake_case DB column to its camelCase BriefFieldDef field', () => {
    const result = toBriefFieldDef(
      row({
        placeholder: 'e.g. SEO, marketing',
        span: 'half',
        rows: 3,
        fallback: 'Not provided',
        value_class_name: 'text-xs',
        chip_class_name: 'bg-purple-500',
        required: true,
      })
    );
    expect(result).toEqual({
      key: 'target_keywords',
      label: 'Target Keywords',
      type: 'text',
      placeholder: 'e.g. SEO, marketing',
      span: 'half',
      rows: 3,
      fallback: 'Not provided',
      valueClassName: 'text-xs',
      chipClassName: 'bg-purple-500',
      required: true,
    });
  });

  it('turns a null/missing optional column into undefined, never null', () => {
    const result = toBriefFieldDef(row({ placeholder: null, span: null, rows: null, fallback: null }));
    expect(result.placeholder).toBeUndefined();
    expect(result.span).toBeUndefined();
    expect(result.rows).toBeUndefined();
    expect(result.fallback).toBeUndefined();
  });
});

describe('groupBriefFieldSchemas', () => {
  it('groups rows by service_type and sorts each group by sort_order', () => {
    const rows: BriefFieldSchemaRow[] = [
      row({ id: '1', service_type: 'seo', key: 'b', sort_order: 2 }),
      row({ id: '2', service_type: 'seo', key: 'a', sort_order: 1 }),
      row({ id: '3', service_type: 'social_media', key: 'c', sort_order: 0 }),
    ];
    const result = groupBriefFieldSchemas(rows);
    expect(result.seo.map((f) => f.key)).toEqual(['a', 'b']);
    expect(result.social_media.map((f) => f.key)).toEqual(['c']);
  });

  it('always includes every known ServiceType key, even with zero rows for it', () => {
    const result = groupBriefFieldSchemas([]);
    expect(Object.keys(result).sort()).toEqual(
      ['branding', 'creation', 'graphic_design', 'interface', 'media_buying', 'moderation', 'seo', 'social_media'].sort()
    );
  });

  it('graphic_design and moderation stay empty by design — no brief template exists for either', () => {
    const result = groupBriefFieldSchemas([row({ service_type: 'seo' })]);
    expect(result.graphic_design).toEqual([]);
    expect(result.moderation).toEqual([]);
  });

  it('returns an empty array for every service type when given no rows at all', () => {
    const result = groupBriefFieldSchemas([]);
    for (const list of Object.values(result)) {
      expect(list).toEqual([]);
    }
  });
});
