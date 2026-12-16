// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { hasNewVersionDeployed } from './versionCheck';

// New tests: versionCheck.ts was at 0% coverage. Needs a real DOM (reads document.querySelector
// for the running page's own <script> tag) and a mocked fetch (re-fetches "/" to read the
// currently-deployed bundle's tag) — jsdom environment via the docblock above.

function setRunningScript(src: string | null) {
  document.head.innerHTML = '';
  if (src !== null) {
    const script = document.createElement('script');
    script.type = 'module';
    script.src = src;
    document.head.appendChild(script);
  }
}

describe('hasNewVersionDeployed', () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    document.head.innerHTML = '';
  });

  afterEach(() => {
    global.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('returns false in dev (no hashed /assets/ bundle tag present, e.g. src="/src/main.tsx")', async () => {
    setRunningScript('/src/main.tsx');
    expect(await hasNewVersionDeployed()).toBe(false);
  });

  it('returns false when no module script tag is present at all', async () => {
    expect(await hasNewVersionDeployed()).toBe(false);
  });

  it('returns false when the freshly-fetched index.html points at the SAME bundle', async () => {
    setRunningScript('/assets/index-AAAAAA.js');
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      text: async () => '<script type="module" src="/assets/index-AAAAAA.js"></script>',
    }) as unknown as typeof fetch;
    expect(await hasNewVersionDeployed()).toBe(false);
  });

  it('returns true when the freshly-fetched index.html points at a DIFFERENT bundle', async () => {
    setRunningScript('/assets/index-AAAAAA.js');
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      text: async () => '<script type="module" src="/assets/index-BBBBBB.js"></script>',
    }) as unknown as typeof fetch;
    expect(await hasNewVersionDeployed()).toBe(true);
  });

  it('returns false (never throws) when the fetch itself fails (offline/blocked)', async () => {
    setRunningScript('/assets/index-AAAAAA.js');
    global.fetch = vi.fn().mockRejectedValue(new Error('network down')) as unknown as typeof fetch;
    expect(await hasNewVersionDeployed()).toBe(false);
  });

  it('returns false when the response is not ok (e.g. a 500 from a broken deploy)', async () => {
    setRunningScript('/assets/index-AAAAAA.js');
    global.fetch = vi.fn().mockResolvedValue({ ok: false, text: async () => '' }) as unknown as typeof fetch;
    expect(await hasNewVersionDeployed()).toBe(false);
  });

  it('returns false when the re-fetched markup has no matching bundle tag at all (never guesses)', async () => {
    setRunningScript('/assets/index-AAAAAA.js');
    global.fetch = vi.fn().mockResolvedValue({ ok: true, text: async () => '<html><body>maintenance</body></html>' }) as unknown as typeof fetch;
    expect(await hasNewVersionDeployed()).toBe(false);
  });
});
