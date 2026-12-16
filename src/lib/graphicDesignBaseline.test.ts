import { describe, expect, it } from 'vitest';
import { getClientServices, CLIENT_SERVICE_OPTIONS, splitClientServices, normalizeClientServices } from './clientServices';

// Ported from scripts/checkGraphicDesignBaseline.ts, as part of the project's testing-strategy
// plan. Covers the "Graphic Design is baseline, not a separate toggle" change requested
// 2026-11-07: every client (existing and new) is treated as having Graphic Design, and the
// Register/Edit Client form no longer offers it as a pick.

describe('CLIENT_SERVICE_OPTIONS', () => {
  it('no longer offers Graphic Design as a selectable toggle', () => {
    expect(CLIENT_SERVICE_OPTIONS.some((opt) => opt.value === 'graphic_design')).toBe(false);
  });
});

describe('getClientServices — always includes graphic_design', () => {
  it('includes it for a client that never had it in services/other_services at all', () => {
    const neverHadIt = getClientServices({ services: ['seo'], other_services: ['interface'] });
    expect(neverHadIt).toContain('graphic_design');
  });

  it('includes it even for a client with completely empty services/other_services', () => {
    const explicitlyEmpty = getClientServices({ services: [], other_services: [] });
    expect(explicitlyEmpty).toContain('graphic_design');
  });

  it('never duplicates it when other_services already (redundantly) lists it', () => {
    const alreadyHasIt = getClientServices({ services: [], other_services: ['graphic_design'] });
    expect(alreadyHasIt.filter((s) => s === 'graphic_design')).toHaveLength(1);
  });
});

describe('normalizeClientServices — stays a pure classifier', () => {
  it('never injects graphic_design on its own', () => {
    expect(normalizeClientServices(['seo'])).not.toContain('graphic_design');
  });

  it('never treats unrelated/unrecognized text as implying graphic_design', () => {
    expect(normalizeClientServices(['totally not a real service'])).not.toContain('graphic_design');
  });
});

describe('splitClientServices — writes graphic_design out on every save', () => {
  it('always includes graphic_design in other_services, regardless of what was passed in', () => {
    const { other_services } = splitClientServices(['seo']);
    expect(other_services).toContain('graphic_design');
  });
});
