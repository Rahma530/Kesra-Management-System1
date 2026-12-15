import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'fs';
import { dirname, join, relative, sep } from 'path';
import { fileURLToPath } from 'url';

// Ported from scripts/checkClientServicesAccess.ts, as part of the project's testing-strategy
// plan (migrating the manual scripts/check*.ts convention onto an automated, CI-enforceable test
// runner). A client's real set of subscribed services is the union of `services` and
// `other_services` — getClientServices(client) in src/lib/clientServices.ts is the one place that
// union is computed, and getClientCustomServices(client) is the one place `other_services`'
// genuine free-text entries are read out. A call site that reads either column directly off an
// existing client-shaped object (client.services / c.services / client.other_services /
// c.other_services) would silently miss the other, with no compile error to catch it. This test
// exists so that gap can never be reintroduced by accident.
//
// Deliberately does NOT match `clientData.services`/`clientData.other_services`: that identifier
// is this codebase's convention for a registration-form/CSV-row payload describing a client not
// yet created (see handleRegisterClient/handleBulkAddClient in App.tsx) — never an existing
// ClientRecord — so it's out of scope; those payloads are themselves expected to already be the
// output of splitClientServices(), not raw selections.

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SRC_DIR = join(ROOT, 'src');
const ALLOWED_FILE = join('src', 'lib', 'clientServices.ts').split(sep).join('/');
const PATTERN = /\b(?:client|c)\.(?:services|other_services)\b/;

function stripLineComment(line: string): string {
  // Best-effort: drop everything from the first `//` onward so a comment explaining
  // "client.services" in prose doesn't trip the check. Does not handle `//` inside a string
  // literal, but that combination doesn't occur with this identifier anywhere in this codebase.
  const idx = line.indexOf('//');
  return idx === -1 ? line : line.slice(0, idx);
}

function listSourceFiles(dir: string): string[] {
  const entries = readdirSync(dir, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...listSourceFiles(full));
    } else if (/\.(ts|tsx)$/.test(entry.name) && !/\.test\.(ts|tsx)$/.test(entry.name)) {
      // Skip test files themselves: this file (and others like it) necessarily contains the
      // literal pattern text in string literals/comments to exercise the detector, which isn't a
      // real client.services/other_services access site.
      files.push(full);
    }
  }
  return files;
}

interface Violation {
  file: string;
  line: number;
  text: string;
}

function scanForViolations(): Violation[] {
  const violations: Violation[] = [];

  for (const absPath of listSourceFiles(SRC_DIR)) {
    const relPath = relative(ROOT, absPath).split(sep).join('/');
    if (relPath === ALLOWED_FILE) continue;

    const lines = readFileSync(absPath, 'utf8').split('\n');
    lines.forEach((raw, index) => {
      const code = stripLineComment(raw);
      if (PATTERN.test(code)) {
        violations.push({ file: relPath, line: index + 1, text: raw.trim() });
      }
    });
  }

  return violations;
}

describe('client.services / other_services direct-access guard', () => {
  describe('detection pattern (synthetic lines)', () => {
    it('flags `client.services` and `client.other_services` off a client-shaped object', () => {
      expect(PATTERN.test(stripLineComment('const svc = client.services;'))).toBe(true);
      expect(PATTERN.test(stripLineComment('if (client.other_services.length) {}'))).toBe(true);
    });

    it('flags the short `c.services` / `c.other_services` alias used in map/filter callbacks', () => {
      expect(PATTERN.test(stripLineComment('clients.map((c) => c.services)'))).toBe(true);
      expect(PATTERN.test(stripLineComment('clients.filter((c) => c.other_services)'))).toBe(true);
    });

    it('does not flag `clientData.services`/`clientData.other_services` (registration-form payload convention)', () => {
      expect(PATTERN.test(stripLineComment('const svc = clientData.services;'))).toBe(false);
      expect(PATTERN.test(stripLineComment('clientData.other_services = [];'))).toBe(false);
    });

    it('does not flag an unrelated property that merely ends in the same words', () => {
      expect(PATTERN.test(stripLineComment('const svc = recipient.services;'))).toBe(false);
    });

    it('ignores a match that only occurs inside a `//` line comment', () => {
      expect(PATTERN.test(stripLineComment('// see client.services for details'))).toBe(false);
      expect(
        PATTERN.test(stripLineComment('doSomething(); // not client.other_services here')),
      ).toBe(false);
    });

    it('still flags real code that precedes a trailing comment on the same line', () => {
      expect(PATTERN.test(stripLineComment('const svc = client.services; // union needed'))).toBe(true);
    });
  });

  describe('repo-wide scan', () => {
    it('finds no direct client.services/other_services access outside src/lib/clientServices.ts', () => {
      const violations = scanForViolations();
      const formatted = violations.map((v) => `${v.file}:${v.line}: ${v.text}`).join('\n');

      expect(violations, `Found direct access outside the allowed file:\n${formatted}`).toHaveLength(0);
    });

    it('confirms the scan itself is not vacuously passing (the allowed file does use these accessors)', () => {
      const allowedAbsPath = join(ROOT, ALLOWED_FILE);
      const lines = readFileSync(allowedAbsPath, 'utf8').split('\n');
      const hasAccessor = lines.some((raw) => PATTERN.test(stripLineComment(raw)));

      expect(hasAccessor).toBe(true);
    });
  });
});
