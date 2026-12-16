// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MAX_EMBEDDED_IMAGE_BYTES, MAX_EMBEDDED_IMAGES, resolveEmbeddableImages } from './embeddableImages';

// New tests: embeddableImages.ts was at 31.57% coverage (only its exported constants were
// exercised indirectly by pdfReportDocLinks.test.ts; resolveEmbeddableImages itself, the actual
// fetch/FileReader/Image pipeline, was untested). Needs jsdom for FileReader (works for real under
// jsdom) and a stubbed global Image (jsdom never actually decodes image bytes, so a real Image's
// onload never fires on its own — this stub drives onload/onerror deterministically per test, the
// same role a mocked fetch plays for the network half).

class FakeImage {
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  naturalWidth = 0;
  naturalHeight = 0;
  private _src = '';
  get src() {
    return this._src;
  }
  set src(value: string) {
    this._src = value;
    // FakeImage.behavior is set per-test right before resolveEmbeddableImages is called.
    queueMicrotask(() => {
      if (FakeImage.behavior === 'success') {
        this.naturalWidth = FakeImage.width;
        this.naturalHeight = FakeImage.height;
        this.onload?.();
      } else {
        this.onerror?.();
      }
    });
  }
  static behavior: 'success' | 'error' = 'success';
  static width = 100;
  static height = 50;
}

function pngResponse(bytes: number, contentType = 'image/png') {
  return {
    ok: true,
    headers: new Headers({ 'content-type': contentType }),
    blob: async () => new Blob([new Uint8Array(bytes)], { type: contentType }),
  };
}

describe('resolveEmbeddableImages', () => {
  const originalFetch = global.fetch;
  const originalImage = global.Image;

  beforeEach(() => {
    FakeImage.behavior = 'success';
    FakeImage.width = 100;
    FakeImage.height = 50;
    // @ts-expect-error - deliberately replacing the global with a minimal test double
    global.Image = FakeImage;
  });

  afterEach(() => {
    global.fetch = originalFetch;
    global.Image = originalImage;
    vi.restoreAllMocks();
  });

  it('resolves a plain fetched PNG to a data: URI with its pixel dimensions', async () => {
    global.fetch = vi.fn().mockResolvedValue(pngResponse(1000)) as unknown as typeof fetch;
    const result = await resolveEmbeddableImages(['https://example.com/a.png']);
    expect(result.size).toBe(1);
    const asset = result.get('https://example.com/a.png');
    expect(asset).toMatchObject({ format: 'PNG', widthPx: 100, heightPx: 50 });
    expect(asset?.dataUrl.startsWith('data:image/png')).toBe(true);
  });

  it('de-duplicates repeated URLs and caps at MAX_EMBEDDED_IMAGES candidates', async () => {
    const fetchMock = vi.fn().mockResolvedValue(pngResponse(10));
    global.fetch = fetchMock as unknown as typeof fetch;
    const urls = Array.from({ length: MAX_EMBEDDED_IMAGES + 10 }, (_, i) => `https://example.com/${i % (MAX_EMBEDDED_IMAGES + 5)}.png`);
    await resolveEmbeddableImages(urls);
    const uniqueUrls = new Set(urls);
    expect(fetchMock).toHaveBeenCalledTimes(Math.min(uniqueUrls.size, MAX_EMBEDDED_IMAGES));
  });

  it('skips a URL whose response is not ok, without affecting the others', async () => {
    global.fetch = vi.fn().mockImplementation((url: string) =>
      url.includes('bad') ? Promise.resolve({ ok: false }) : Promise.resolve(pngResponse(10))
    ) as unknown as typeof fetch;
    const result = await resolveEmbeddableImages(['https://x/bad.png', 'https://x/good.png']);
    expect(result.has('https://x/bad.png')).toBe(false);
    expect(result.has('https://x/good.png')).toBe(true);
  });

  it('skips a URL whose actual Content-Type is not a recognized embeddable format', async () => {
    global.fetch = vi.fn().mockResolvedValue(pngResponse(10, 'application/pdf')) as unknown as typeof fetch;
    const result = await resolveEmbeddableImages(['https://x/file.pdf']);
    expect(result.size).toBe(0);
  });

  it('never trusts the URL\'s file extension over the real Content-Type', async () => {
    // A signed Storage URL path ending in .png but actually serving a non-image Content-Type.
    global.fetch = vi.fn().mockResolvedValue(pngResponse(10, 'text/html')) as unknown as typeof fetch;
    const result = await resolveEmbeddableImages(['https://x/looks-like.png']);
    expect(result.size).toBe(0);
  });

  it('skips an oversized blob (over MAX_EMBEDDED_IMAGE_BYTES)', async () => {
    global.fetch = vi.fn().mockResolvedValue(pngResponse(MAX_EMBEDDED_IMAGE_BYTES + 1)) as unknown as typeof fetch;
    const result = await resolveEmbeddableImages(['https://x/huge.png']);
    expect(result.size).toBe(0);
  });

  it('accepts a blob exactly at the byte cap', async () => {
    global.fetch = vi.fn().mockResolvedValue(pngResponse(MAX_EMBEDDED_IMAGE_BYTES)) as unknown as typeof fetch;
    const result = await resolveEmbeddableImages(['https://x/exact.png']);
    expect(result.size).toBe(1);
  });

  it('skips a URL whose bytes fail to decode as a real image (Image.onerror)', async () => {
    FakeImage.behavior = 'error';
    global.fetch = vi.fn().mockResolvedValue(pngResponse(10)) as unknown as typeof fetch;
    const result = await resolveEmbeddableImages(['https://x/corrupt.png']);
    expect(result.size).toBe(0);
  });

  it('never throws when fetch itself rejects (network error) — logs and skips instead', async () => {
    global.fetch = vi.fn().mockRejectedValue(new Error('network down')) as unknown as typeof fetch;
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const result = await resolveEmbeddableImages(['https://x/fail.png']);
    expect(result.size).toBe(0);
    expect(consoleSpy).toHaveBeenCalled();
  });

  it('recognizes every format in the allowlist: jpeg/jpg/png/webp/gif/svg', async () => {
    const types: Record<string, string> = {
      'https://x/a.jpg': 'image/jpeg',
      'https://x/b.jpg2': 'image/jpg',
      'https://x/c.webp': 'image/webp',
      'https://x/d.gif': 'image/gif',
      'https://x/e.svg': 'image/svg+xml',
    };
    global.fetch = vi.fn().mockImplementation((url: string) => Promise.resolve(pngResponse(10, types[url]))) as unknown as typeof fetch;
    const result = await resolveEmbeddableImages(Object.keys(types));
    expect(result.size).toBe(5);
    expect(result.get('https://x/a.jpg')?.format).toBe('JPEG');
    expect(result.get('https://x/d.gif')?.format).toBe('GIF');
    expect(result.get('https://x/e.svg')?.format).toBe('SVG');
  });
});
