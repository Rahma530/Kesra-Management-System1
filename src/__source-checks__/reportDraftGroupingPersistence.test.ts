import fs from 'node:fs';
import { describe, expect, it } from 'vitest';

// Ported from scripts/checkReportDraftGroupingPersistence.ts. Static source-text regression checks
// for the fix where "AI Summary" and "Group similar entries" used to silently undo each other.

const workspace = fs.readFileSync('src/components/reporting/ReportDraftWorkspace.tsx', 'utf8').replace(/\r\n/g, '\n');

describe('report draft grouping persistence', () => {
  it('activeWorkLogGroups is its own state, separate from draftText/previewManifest', () => {
    expect(workspace).toContain('const [activeWorkLogGroups, setActiveWorkLogGroups] = useState<WorkItemGroup[] | undefined>(undefined);');
  });

  it('workItemsFromOriginalSources groups by the active WorkItemGroup[] before building work items', () => {
    const helperStart = workspace.indexOf('const workItemsFromOriginalSources = async (');
    const helperEnd = workspace.indexOf('\n  const buildPreview', helperStart);
    expect(helperStart).toBeGreaterThanOrEqual(0);
    expect(helperEnd).toBeGreaterThan(helperStart);
    const helperBody = workspace.slice(helperStart, helperEnd);
    expect(helperBody).toContain('groups?: WorkItemGroup[]');
    expect(helperBody).toContain('const effectiveGroups: WorkItemGroup[] = groups && groups.length');
    expect(helperBody).toContain('return { items, groups: effectiveGroups };');
  });

  it('requestAiSummary reads the current draft text directly and resets the active grouping afterward', () => {
    const aiStart = workspace.indexOf('const requestAiSummary = async () =>');
    const aiEnd = workspace.indexOf('\n  // "Group similar entries"', aiStart);
    expect(aiStart).toBeGreaterThanOrEqual(0);
    expect(aiEnd).toBeGreaterThan(aiStart);
    const aiBody = workspace.slice(aiStart, aiEnd);
    expect(aiBody).toContain('parseReportContentIntoParagraphs(draftText)');
    expect(aiBody).not.toContain('activeWorkLogGroups,');
    expect(aiBody).not.toContain('composeManifestContent(');
    expect(aiBody).toContain('setDraftTextWithUndo(serializeStructuredReportText(restoredResult), undefined);');
  });

  it('groupSimilarEntries groups from whatever text is currently active (possibly AI-rephrased)', () => {
    const groupStart = workspace.indexOf('const groupSimilarEntries = async () =>');
    const groupEnd = workspace.indexOf('\n  const applySuggestion', groupStart);
    expect(groupStart).toBeGreaterThanOrEqual(0);
    expect(groupEnd).toBeGreaterThan(groupStart);
    const groupBody = workspace.slice(groupStart, groupEnd);
    expect(groupBody).toContain('const activeTextById = new Map<string, string>();');
    expect(groupBody).toContain('activeTextById.get(source.source_id) ?? String(source.snapshot.summary_text || \'\').trim();');
    expect(groupBody).toContain(
      "setDraftTextWithUndo(composeManifestContent(manifest, creatorNote, names, creativeSubject, attachmentLinksByTask, attachmentLinksByLog, result.result.groups, workLogServiceGrouping, effectiveScopeType === 'employee'), result.result.groups);"
    );
  });

  it('one-step Undo restores both the draft text and the active grouping together', () => {
    expect(workspace).toContain(
      'const [undoSnapshot, setUndoSnapshot] = useState<{ text: string; groups: WorkItemGroup[] | undefined } | null>(null);'
    );
    expect(workspace).toContain('setUndoSnapshot({ text: draftText, groups: activeWorkLogGroups });');
    expect(workspace).toContain('setActiveWorkLogGroups(undoSnapshot.groups);');
  });
});
