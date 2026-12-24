import fs from 'node:fs';
import { describe, expect, it } from 'vitest';

// Ported from scripts/checkReportRevertToOriginalSources.ts. Static source-text regression check
// for "Revert to original sources" — rebuilds the draft text from a fresh source manifest with no
// grouping and no AI rephrase.

const workspace = fs.readFileSync('src/components/reporting/ReportDraftWorkspace.tsx', 'utf8').replace(/\r\n/g, '\n');

describe('revertToOriginalSources', () => {
  it('fetches a fresh manifest and composes the draft with no grouping, via the one-step-undo setter', () => {
    const fnStart = workspace.indexOf('const revertToOriginalSources = async () =>');
    const fnEnd = workspace.indexOf('\n  const applySuggestion', fnStart);
    expect(fnStart).toBeGreaterThanOrEqual(0);
    expect(fnEnd).toBeGreaterThan(fnStart);
    const fnBody = workspace.slice(fnStart, fnEnd);
    expect(fnBody).toContain('const manifest = await fetchSourceManifest();');
    expect(fnBody).toContain(
      "composeManifestContent(manifest, creatorNote, names, creativeSubject, attachmentLinksByTask, attachmentLinksByLog, undefined, workLogServiceGrouping, effectiveScopeType === 'employee')"
    );
    expect(/setDraftTextWithUndo\(\s*composeManifestContent\([^)]*\),\s*undefined\s*\);/.test(fnBody)).toBe(true);
  });

  it('the button is wired into the already-open-report toolbar', () => {
    expect(workspace).toContain('onClick={revertToOriginalSources}');
    expect(workspace).toContain('Revert to original sources</button>');
  });
});
