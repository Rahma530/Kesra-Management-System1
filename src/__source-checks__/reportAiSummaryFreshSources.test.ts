import fs from 'node:fs';
import { describe, expect, it } from 'vitest';

// Ported from scripts/checkReportAiSummaryFreshSources.ts. Static source-text regression checks:
// the Compare/period-summary AI generation path must always rebuild its source manifest and
// comparison per click (never reuse a same-period row or stale React state), while the per-report
// draft workspace's AI Summary action (revised 2026-12-03) must read the CURRENT draft text
// (manual edits included) rather than re-fetching a fresh manifest.

const readSource = (path: string) => fs.readFileSync(path, 'utf8').replace(/\r\n/g, '\n');
const hub = readSource('src/components/ReportsHub.tsx');
const workspace = readSource('src/components/reporting/ReportDraftWorkspace.tsx');
const app = readSource('src/App.tsx');
const dashboard = readSource('src/components/ClientDashboard.tsx');
const engine = readSource('src/lib/reportingEngine.ts');

describe('AI Summary / Compare generation always uses fresh sources', () => {
  it('ReportsHub.tsx generates a fresh comparison per click instead of reusing a same-period row', () => {
    expect(hub).toContain('const generateComparisonForSummary');
    expect(hub).toContain('const comparison = await onGenerateComparison(');
    expect(hub).toContain('resolvedScope,\n      mode,');
    expect(hub).not.toContain('ensureComparisonForSummary as resolveOrGenerateComparison');
  });

  it('ClientDashboard.tsx has its own independent AI Summary wiring with no reuse-shortcut', () => {
    expect(dashboard).not.toContain('ensureComparisonForSummary as resolveOrGenerateComparison');
    expect(dashboard).not.toContain('resolveOrGenerateComparison(');
    expect(dashboard).toContain('if (!onGenerateComparison) return null;');
  });

  it('the shared lookup-or-generate reuse-shortcut helper no longer exists at all', () => {
    expect(engine).not.toContain('export async function ensureComparisonForSummary');
  });

  it('requestAiSummary reads the current draft text as-is, never re-fetching a fresh manifest', () => {
    const requestStart = workspace.indexOf('const requestAiSummary = async () =>');
    const requestEnd = workspace.indexOf('\n  // "Group similar entries"', requestStart);
    expect(requestStart).toBeGreaterThanOrEqual(0);
    expect(requestEnd).toBeGreaterThan(requestStart);
    const requestBody = workspace.slice(requestStart, requestEnd);
    expect(requestBody).toContain('parseReportContentIntoParagraphs(draftText)');
    expect(requestBody).toContain('onGenerateStructuredReport(');
    expect(requestBody).not.toContain('fetchSourceManifest()');
    expect(requestBody).not.toContain('composeManifestContent(');
    expect(workspace).not.toContain('const workItemsForAiSummary');
    expect(workspace).not.toContain('previewManifest ? previewManifest.sources : sources');
  });

  it('the draft-text-preserving behavior is documented in the workspace source', () => {
    expect(workspace).toContain('AI Summary now reads the CURRENT draftText');
  });

  it('the Reports workspace opens as a normal period summary, not Compare', () => {
    expect(hub).toContain("useState<ReportMode>('period_summary')");
  });

  it('the app boundary still invokes ai-router for the current request', () => {
    expect(app).toContain("supabaseRaw.functions.invoke('ai-router'");
    expect(app).toContain("task: 'CAMPAIGN_SUMMARY'");
  });

  it('handleGenerateComparison fetches fresh clients/campaigns/tasks/insights before computing metrics', () => {
    const handlerStart = app.indexOf('const handleGenerateComparison = async (');
    const handlerEnd = app.indexOf('\n  const createVersionedComparisonDraft', handlerStart);
    expect(handlerStart).toBeGreaterThanOrEqual(0);
    expect(handlerEnd).toBeGreaterThan(handlerStart);
    const handlerBody = app.slice(handlerStart, handlerEnd);
    expect(handlerBody).toContain("supabaseRaw.from('clients').select(NON_SENSITIVE_CLIENT_COLUMNS).in('id', clientIds)");
    expect(handlerBody).toContain("supabaseRaw.from('campaigns').select('*').in('client_id', clientIds)");
    expect(handlerBody).toContain("supabaseRaw.from('tasks').select('*').in('client_id', clientIds)");
    expect(handlerBody).toContain("supabase.from('social_insights').select('*').in('client_id', clientIds)");
    expect(handlerBody).toContain("supabase.from('seo_insights').select('*').in('client_id', clientIds)");
    expect(handlerBody).toContain(
      'generateClientComparison(freshClients, current, previous!, freshCampaigns, freshTasks, freshSocialInsights, freshSeoInsights, serviceFilter)'
    );
    expect(handlerBody).toContain(
      'generatePeriodSummary(freshClients, current, freshCampaigns, freshTasks, freshSocialInsights, freshSeoInsights, serviceFilter)'
    );
  });
});
