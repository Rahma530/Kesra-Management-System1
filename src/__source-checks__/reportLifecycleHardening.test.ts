import fs from 'node:fs';
import { describe, expect, it } from 'vitest';

// Ported from scripts/checkReportLifecycleHardening.ts. Static source-text regression checks over
// the report lifecycle migrations and the components/Edge Function that consume them (none of this
// logic is exported as a plain TS unit — it lives in SQL and component source).

const migration = fs.readFileSync('supabase/migrations/20261107300000_report_workspace_lifecycle_hardening.sql', 'utf8');
const lockdown = fs.readFileSync('supabase/migrations/20261107400000_report_workspace_direct_write_lockdown.sql', 'utf8');
const workspace = fs.readFileSync('src/components/reporting/ReportDraftWorkspace.tsx', 'utf8');
const reportsHub = fs.readFileSync('src/components/ReportsHub.tsx', 'utf8');
const comparisonDisplay = fs.readFileSync('src/components/reporting/ComparisonDisplay.tsx', 'utf8');
const app = fs.readFileSync('src/App.tsx', 'utf8');
const router = fs.readFileSync('supabase/functions/ai-router/index.ts', 'utf8');
const portal = fs.readFileSync('src/components/clientPortal/ClientPortalView.tsx', 'utf8');
const legacyView = fs.readFileSync('src/components/reporting/MonthlyReportDraftView.tsx', 'utf8');
const config = fs.readFileSync('supabase/config.toml', 'utf8');
const transactionTests = fs.readFileSync(
  'supabase/verification/20261107300001_report_workspace_lifecycle_transaction_tests.sql',
  'utf8'
);

describe('report lifecycle migration', () => {
  const required = [
    'create_report_draft_v2', 'preview_report_sources_v2', 'employee_scope_mode',
    "status='final'", 'Final or archived reports are immutable', 'delete_report_permanently',
    'report_deletion_tombstones', 'Archive the report before permanent deletion', 'content_hash',
    'save_report_version_v2', 'archive_report_v2', 'approve_report_v2',
    "type='client' and status='final' and archived_at is null", 'for update',
  ];

  it.each(required)('contains: %s', (fragment) => {
    expect(migration).toContain(fragment);
  });

  it('Selected Clients can be empty on the server', () => {
    expect(migration).toContain("p_employee_scope_mode='selected_clients' and cardinality(v_ids)=0");
  });

  it('selected client ids are server-authorized', () => {
    expect(migration).toContain('not public.report_scope_accessible(id, null)');
  });

  it('every report_scope_accessible call passes an agent-id argument', () => {
    expect(/report_scope_accessible\([^,()]+\)/.test(migration)).toBe(false);
  });

  it('legacy report creation is idempotent', () => {
    expect(migration).toContain("'legacy-'||md5(concat_ws");
  });
});

describe('direct-write lockdown migration', () => {
  it.each([
    'revoke update (status,approved_by,approved_at,comparison_id,period,client_id,type,updated_at)',
    'revoke insert (%s) on table public.%I from public, anon, authenticated',
  ])('contains: %s', (fragment) => {
    expect(lockdown).toContain(fragment);
  });
});

describe('Reports workspace UI', () => {
  it('has top-bar employee selection, multi-select, unsaved guard, and duplicate-submit protection', () => {
    expect(reportsHub).toContain('-- Select an agent --');
    expect(workspace).toContain('Select All');
    expect(workspace).toContain('Clear All');
    expect(workspace).toContain('confirmDiscard');
    expect(workspace).toContain('creationKey.current ||= crypto.randomUUID()');
  });

  it('App.tsx has no direct legacy reports write bypass', () => {
    expect(app).not.toContain("from('reports').insert");
    expect(app).not.toContain("from('reports').update");
  });

  it('REPORT_REWRITE is grounded from saved server-side source items', () => {
    expect(router).toContain("from('report_source_items')");
    expect(router).toContain('are always discarded below');
  });

  it('enforces concurrency RPCs and saved-version-only actions', () => {
    expect(workspace).toContain("rpc('save_report_version_v2'");
    expect(workspace).toContain("rpc('archive_report_v2'");
    expect(workspace).toContain("rpc('approve_report_v2'");
    expect(workspace).toContain('draftText !== currentVersion.content_text');
  });

  it.each(['Reports (', 'All My Clients (', 'Specific Client', 'Pull sources'])(
    'has the unified single-page section/control: %s',
    (label) => {
      expect(reportsHub.includes(label) || workspace.includes(label)).toBe(true);
    }
  );

  it('the old "Setup"/"Versioned Report Workspace" headings are gone', () => {
    expect(reportsHub).not.toContain('>Setup<');
    expect(workspace).not.toContain('Versioned Report Workspace');
  });

  it('the old separate Comparison section/title and its two mode buttons are gone', () => {
    expect(/<span>Comparison<\/span>/.test(reportsHub)).toBe(false);
    expect(reportsHub).not.toContain('>Comparison Report<');
    expect(reportsHub).not.toContain('>Period Report<');
  });

  it('the Compare toggle and comparison results live under the draft', () => {
    expect(reportsHub).toContain('Compare');
    expect(reportsHub).toContain('Calculate comparison');
    expect(reportsHub).toContain('Save selected as report');
  });

  it('the Activity tab stays mounted (CSS-hidden, not unmounted) alongside the report tab', () => {
    expect(reportsHub).toContain('سجل النشاط');
    expect(reportsHub).toContain("activeTab === 'activity' ? undefined : { display: 'none' }");
    expect(reportsHub).toContain("activeTab === 'report' ? undefined : { display: 'none' }");
  });

  it.each(['Weekly', 'Monthly', 'Quarterly', 'Yearly', 'Custom Range'])('has the period shortcut button: %s', (label) => {
    expect(reportsHub).toContain(label);
  });

  it('period shortcuts are wired to reportingEngine.ts resolveComparisonPeriods', () => {
    expect(reportsHub).toContain('applyPeriodShortcut');
    expect(reportsHub).toContain('resolveComparisonPeriods');
  });

  it('comparison cards do not duplicate report/AI generation actions', () => {
    expect(/\n\s+canGenerateReport(?:\s|=)/.test(reportsHub)).toBe(false);
    expect((reportsHub.match(/onGenerateAiSummary=\{onGenerateAiSummary\}/g) || []).length).toBeLessThanOrEqual(1);
  });

  it('saved and archived report lists are separated and actionable', () => {
    expect(comparisonDisplay).toContain("archiveMode?: 'active' | 'archived' | 'all'");
    expect(comparisonDisplay).toContain("r.archived_at ? 'Open / Restore' : 'Open'");
  });

  it('permanent-delete UI uses the lifecycle RPC and explains its destructive scope', () => {
    expect(workspace).toContain("rpc('delete_report_permanently'");
    expect(workspace).toContain('Original tasks, activity logs, campaigns, and client data are not deleted');
    expect(workspace).toContain('but the report cannot be restored');
  });
});

describe('client portal and legacy reports', () => {
  it('the portal query is final-and-active only', () => {
    expect(portal).toContain(".eq('status', 'final').is('archived_at', null)");
  });

  it('a legacy report never re-derives from live Task/Brief data', () => {
    expect(legacyView).toContain('intentionally not re-derived');
    expect(legacyView).not.toContain('computeClientTaskCompletionStats');
  });
});

describe('config and rollback verification', () => {
  it('ai-router has JWT verification enabled', () => {
    expect(config).toContain('[functions.ai-router]');
    expect(config).toContain('verify_jwt = true');
  });

  it.each(['stale preview hash', 'idempotent retry', 'final report was editable', 'ordinary agent deleted', 'content_hash'])(
    'rollback behavior is verified: %s',
    (behavior) => {
      expect(transactionTests).toContain(behavior);
    }
  );
});
