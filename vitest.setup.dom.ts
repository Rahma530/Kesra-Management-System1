// Registers @testing-library/jest-dom's extra matchers (toBeInTheDocument, toHaveTextContent,
// etc.) globally. Safe to load even for plain-logic tests running under environment: 'node' — it
// only extends `expect`, it doesn't touch the DOM itself, so it never breaks a non-component test.
import '@testing-library/jest-dom/vitest';
import { afterEach } from 'vitest';
import { cleanup } from '@testing-library/react';

// React Testing Library's own auto-cleanup only registers itself when it finds a GLOBAL
// `afterEach` (i.e. test.globals: true in the Vitest config) — this project doesn't set that, so
// without this, a component rendered in one test stays in the jsdom document for the next test in
// the same file, which is exactly what caused the very first component test batch to see
// `getByRole('button')` match two buttons instead of one. Calling cleanup() ourselves here is the
// explicit, config-independent equivalent. A no-op for every plain logic test (no DOM ever
// rendered there), so it's safe in the shared setupFiles list alongside node-environment tests.
afterEach(() => {
  cleanup();
});
