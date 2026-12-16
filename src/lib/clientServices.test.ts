import { describe, expect, it } from 'vitest';
import {
  CLIENT_SERVICES,
  COMPREHENSIVE_SERVICES,
  clientServicesChanged,
  getClientCustomServices,
  getClientServices,
  getDisplayableClientServices,
  normalizeClientServices,
  splitClientServices,
} from './clientServices';

// New tests (Phase 2 of the coverage roadmap, continued): clientServices.ts was still only
// lightly covered. Every function is a pure string/array classifier, so the whole file is
// testable directly.

describe('normalizeClientServices', () => {
  it('expands شاملة/comprehensive into its 4-service bundle', () => {
    expect(normalizeClientServices(['comprehensive'])).toEqual(COMPREHENSIVE_SERVICES);
    expect(normalizeClientServices(['شاملة'])).toEqual(COMPREHENSIVE_SERVICES);
  });

  it('maps the historical "creative" subscription to social_media', () => {
    expect(normalizeClientServices(['creative'])).toEqual(['social_media']);
  });

  it('recognizes Arabic and English aliases for interface/creation/branding/graphic_design', () => {
    expect(normalizeClientServices(['واجهة'])).toEqual(['interface']);
    expect(normalizeClientServices(['ui/ux'])).toEqual(['interface']);
    expect(normalizeClientServices(['إنشاء'])).toEqual(['creation']);
    expect(normalizeClientServices(['الهوية البصرية'])).toEqual(['branding']);
    expect(normalizeClientServices(['هوية'])).toEqual(['branding']);
    expect(normalizeClientServices(['تصميم جرافيك'])).toEqual(['graphic_design']);
    expect(normalizeClientServices(['graphic design'])).toEqual(['graphic_design']);
  });

  it('recognizes a canonical ServiceType value case-insensitively', () => {
    expect(normalizeClientServices(['SEO'])).toEqual(['seo']);
  });

  it('drops an unrecognized/free-text value entirely', () => {
    expect(normalizeClientServices(['Photography'])).toEqual([]);
  });

  it('dedupes and returns results in CLIENT_SERVICES canonical order, not input order', () => {
    expect(normalizeClientServices(['media_buying', 'seo', 'seo'])).toEqual(['seo', 'media_buying']);
  });

  it('returns an empty array for null/undefined/empty input', () => {
    expect(normalizeClientServices(null)).toEqual([]);
    expect(normalizeClientServices(undefined)).toEqual([]);
    expect(normalizeClientServices([])).toEqual([]);
  });
});

describe('splitClientServices', () => {
  it('puts the 3 core services in `services` and nothing else', () => {
    expect(splitClientServices(['seo', 'social_media', 'media_buying'])).toEqual({
      services: ['seo', 'social_media', 'media_buying'],
      other_services: ['graphic_design'],
    });
  });

  it('always includes graphic_design in other_services, even with no explicit input', () => {
    expect(splitClientServices([])).toEqual({ services: [], other_services: ['graphic_design'] });
    expect(splitClientServices(null)).toEqual({ services: [], other_services: ['graphic_design'] });
  });

  it('شاملة expands to the 3 core services plus interface in other_services', () => {
    expect(splitClientServices(['شاملة'])).toEqual({
      services: ['seo', 'social_media', 'media_buying'],
      other_services: ['interface', 'graphic_design'],
    });
  });

  it('routes interface/creation/branding/moderation into other_services, never services', () => {
    const result = splitClientServices(['interface', 'creation', 'branding', 'moderation']);
    expect(result.services).toEqual([]);
    expect(result.other_services).toEqual(expect.arrayContaining(['interface', 'creation', 'branding', 'moderation', 'graphic_design']));
  });

  it('keeps an unrecognized value as free text, trimmed, with original casing', () => {
    expect(splitClientServices(['  Photography  '])).toEqual({
      services: [],
      other_services: ['graphic_design', 'Photography'],
    });
  });

  it('dedupes free text case-insensitively while keeping the first occurrence\'s casing', () => {
    expect(splitClientServices(['Photography', 'photography', 'PHOTOGRAPHY'])).toEqual({
      services: [],
      other_services: ['graphic_design', 'Photography'],
    });
  });

  it('drops blank/whitespace-only entries', () => {
    expect(splitClientServices(['', '   ', 'seo'])).toEqual({ services: ['seo'], other_services: ['graphic_design'] });
  });

  it('never shares a value between services and other_services for any input', () => {
    const result = splitClientServices(['seo', 'شاملة', 'creative', 'interface', 'Custom Thing']);
    const overlap = result.services.filter((s) => (result.other_services as string[]).includes(s));
    expect(overlap).toEqual([]);
  });
});

describe('getClientServices', () => {
  it('merges services + other_services and always includes graphic_design as baseline', () => {
    expect(getClientServices({ services: ['seo'], other_services: ['interface'] })).toEqual(['seo', 'interface', 'graphic_design']);
  });

  it('does not duplicate graphic_design when it is already present in other_services', () => {
    expect(getClientServices({ services: [], other_services: ['graphic_design'] })).toEqual(['graphic_design']);
  });

  it('returns just the baseline for a client with no stored services at all', () => {
    expect(getClientServices({})).toEqual(['graphic_design']);
  });
});

describe('getDisplayableClientServices', () => {
  it('filters out the baseline graphic_design badge from the display list', () => {
    expect(getDisplayableClientServices({ services: ['seo'], other_services: [] })).toEqual(['seo']);
  });

  it('returns an empty list for a client with only the graphic_design baseline', () => {
    expect(getDisplayableClientServices({})).toEqual([]);
  });
});

describe('getClientCustomServices', () => {
  it('returns only genuinely unrecognized other_services entries', () => {
    expect(getClientCustomServices({ other_services: ['interface', 'graphic_design', 'Photography'] })).toEqual(['Photography']);
  });

  it('dedupes case-insensitively, keeping the first casing, and drops blanks', () => {
    expect(getClientCustomServices({ other_services: ['Photography', 'photography', '  ', ''] })).toEqual(['Photography']);
  });

  it('returns an empty array when every entry is recognized or there are none', () => {
    expect(getClientCustomServices({ other_services: ['seo', 'interface'] })).toEqual([]);
    expect(getClientCustomServices({})).toEqual([]);
  });
});

describe('clientServicesChanged', () => {
  it('reports no change when both columns match the next value, order-independent', () => {
    const client = { services: ['media_buying', 'seo'], other_services: ['graphic_design'] };
    const next = { services: ['seo', 'media_buying'], other_services: ['graphic_design'] };
    expect(clientServicesChanged(client, next)).toEqual({ servicesChanged: false, otherServicesChanged: false });
  });

  it('reports services changed when the set of values differs', () => {
    const client = { services: ['seo'], other_services: [] };
    const next = { services: ['seo', 'media_buying'], other_services: [] };
    expect(clientServicesChanged(client, next).servicesChanged).toBe(true);
  });

  it('reports other_services changed independently of services', () => {
    const client = { services: ['seo'], other_services: ['graphic_design'] };
    const next = { services: ['seo'], other_services: ['graphic_design', 'interface'] };
    expect(clientServicesChanged(client, next)).toEqual({ servicesChanged: false, otherServicesChanged: true });
  });

  it('treats a missing column on the client as an empty array', () => {
    const client = {};
    const next = { services: [], other_services: [] };
    expect(clientServicesChanged(client, next)).toEqual({ servicesChanged: false, otherServicesChanged: false });
  });
});

describe('CLIENT_SERVICES', () => {
  it('lists every valid service type exactly once', () => {
    expect(new Set(CLIENT_SERVICES).size).toBe(CLIENT_SERVICES.length);
    expect(CLIENT_SERVICES).toEqual(
      expect.arrayContaining(['seo', 'social_media', 'media_buying', 'interface', 'creation', 'branding', 'graphic_design', 'moderation'])
    );
  });
});
