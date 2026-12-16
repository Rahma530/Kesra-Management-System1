import fs from 'node:fs';
import { describe, expect, it } from 'vitest';

// Ported from scripts/checkReportDraftReportsReferenceReset.ts. Static source-text regression
// check guarding a real reported bug: the report-switch effect used to depend on the whole
// `reports` array (a prop mirroring App.tsx's GLOBAL list of every report), which gets a new
// reference on ANY unrelated mutation anywhere in the app — not only when the open report changes
// — silently re-running the effect and wiping the in-progress draft/grouping/undo state. Fix: read
// the report list through a ref (always current, not reactive) and key the effect only on
// selectedReportId.

const workspace = fs.readFileSync('src/components/reporting/ReportDraftWorkspace.tsx', 'utf8').replace(/\r\n/g, '\n');

describe('report-switch effect reads reports through a non-reactive ref', () => {
  it('reportsRef mirror is declared and kept current every render', () => {
    expect(workspace).toContain('const reportsRef = useRef(reports);');
    expect(workspace).toContain('reportsRef.current = reports;');
  });

  it('the report-switch effect looks up the open report via reportsRef.current and depends only on selectedReportId', () => {
    const effectStart = workspace.indexOf('useEffect(() => {\n    // A previously-pulled preview is scoped to whichever report was open');
    expect(effectStart).toBeGreaterThanOrEqual(0);
    const effectEnd = workspace.indexOf('\n  const createDraft = async', effectStart);
    expect(effectEnd).toBeGreaterThan(effectStart);
    const effectBody = workspace.slice(effectStart, effectEnd);

    expect(effectBody).toContain('reportsRef.current.find((item) => item.id === selectedReportId)');
    expect(/\}, \[selectedReportId\]\);/.test(effectBody)).toBe(true);
    // Any bare `reports` reference left in the (non-comment) effect body, other than `reportsRef`,
    // would mean something reads the reactive prop directly again inside this effect.
    expect(/\breports\b(?!Ref)/.test(effectBody.replace(/\/\/.*$/gm, ''))).toBe(false);
  });
});
