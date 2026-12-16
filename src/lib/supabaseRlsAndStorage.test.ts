import { describe, expect, it } from 'vitest';
import {
  buildAttachmentStoragePath,
  buildBriefAttachmentStoragePath,
  buildClientAccessAttachmentStoragePath,
  buildClientContractStoragePath,
  buildClientRenewalPaymentStoragePath,
  buildDailyLogAttachmentStoragePath,
  buildMeetingRecordingStoragePath,
  buildReportImageStoragePath,
  isCampaignAccessibleUnderRLS,
  isClientAccessibleUnderRLS,
  isTaskAccessibleUnderRLS,
  sanitizeAttachmentFilename,
  sanitizeSupabaseKey,
  sanitizeSupabaseUrl,
} from './supabase';
import type { CampaignRecord, ClientRecord, TaskRecord, UserRecord } from '../types/database';

// New tests (Phase 2 of the coverage roadmap, continued) for supabase.ts's pure helpers: URL/key
// sanitization, Storage path building, and the branches of the client/campaign/task RLS mirrors
// that depend only on the viewer and the record itself. Several branches of
// isClientAccessibleUnderRLS/isCampaignAccessibleUnderRLS/isTaskAccessibleUnderRLS instead read
// this module's internal inMemoryAssignments/inMemoryTasks/inMemoryClients/inMemoryUsers arrays
// (seeded once from data/initialData.ts at module load, with no exported way to inject test data)
// — those branches (e.g. media_buying_agent's assignment check, a team lead's creator/assignee
// team lookup, subtask-visibility recursion) are left for a later phase that either seeds
// fixtures matching the real initial data or adds an injectable store.

describe('sanitizeSupabaseUrl', () => {
  it('falls back to the default placeholder for a missing/empty/placeholder value', () => {
    expect(sanitizeSupabaseUrl(undefined)).toBe('https://placeholder-project.supabase.co');
    expect(sanitizeSupabaseUrl('')).toBe('https://placeholder-project.supabase.co');
    expect(sanitizeSupabaseUrl('MY_SUPABASE_URL')).toBe('https://placeholder-project.supabase.co');
    expect(sanitizeSupabaseUrl('""')).toBe('https://placeholder-project.supabase.co');
  });

  it('adds https:// when the scheme is missing', () => {
    expect(sanitizeSupabaseUrl('myproject.supabase.co')).toBe('https://myproject.supabase.co');
  });

  it('keeps an explicit http:// scheme and returns just the origin', () => {
    expect(sanitizeSupabaseUrl('http://myproject.supabase.co/some/path?x=1')).toBe('http://myproject.supabase.co');
  });

  it('strips a trailing path/query, keeping only the origin', () => {
    expect(sanitizeSupabaseUrl('https://myproject.supabase.co/rest/v1/')).toBe('https://myproject.supabase.co');
  });

  it('falls back to the default for an unparseable value', () => {
    expect(sanitizeSupabaseUrl('https://')).toBe('https://placeholder-project.supabase.co');
  });
});

describe('sanitizeSupabaseKey', () => {
  it('falls back to the default placeholder for a missing/empty/placeholder value', () => {
    expect(sanitizeSupabaseKey(undefined)).toBe('eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.e30.placeholder_anon_key');
    expect(sanitizeSupabaseKey('')).toBe('eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.e30.placeholder_anon_key');
    expect(sanitizeSupabaseKey('MY_SUPABASE_ANON_KEY')).toBe('eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.e30.placeholder_anon_key');
  });

  it('trims and returns a real-looking key unchanged', () => {
    expect(sanitizeSupabaseKey('  real-anon-key-value  ')).toBe('real-anon-key-value');
  });
});

describe('sanitizeAttachmentFilename', () => {
  it('strips a directory path, keeping only the basename', () => {
    expect(sanitizeAttachmentFilename('/etc/passwd')).toBe('passwd');
    expect(sanitizeAttachmentFilename('C:\\Users\\me\\file.pdf')).toBe('file.pdf');
  });

  it('strips leading dots (blocks traversal and hidden-file tricks)', () => {
    expect(sanitizeAttachmentFilename('../../secret.txt')).toBe('secret.txt');
    expect(sanitizeAttachmentFilename('..hidden.txt')).toBe('hidden.txt');
  });

  it('replaces unsafe characters with underscores', () => {
    expect(sanitizeAttachmentFilename('my file (final) #1.pdf')).toBe('my_file__final___1.pdf');
  });

  it('keeps a normal safe filename unchanged', () => {
    expect(sanitizeAttachmentFilename('report-2026-10.pdf')).toBe('report-2026-10.pdf');
  });

  it('truncates an overly long filename to 100 characters', () => {
    const long = `${'a'.repeat(150)}.pdf`;
    expect(sanitizeAttachmentFilename(long).length).toBeLessThanOrEqual(100);
  });

  it('falls back to "file" when sanitizing strips everything away', () => {
    expect(sanitizeAttachmentFilename('...')).toBe('file');
  });
});

describe('build*StoragePath helpers — shared "{first-segment-id}/{secondary-id}[-kind]-{sanitized filename}" convention', () => {
  it('buildAttachmentStoragePath keys on task_id first', () => {
    expect(buildAttachmentStoragePath('task-1', 'att-1', 'My File.pdf')).toBe('task-1/att-1-My_File.pdf');
  });

  it('buildMeetingRecordingStoragePath keys on client_id first', () => {
    expect(buildMeetingRecordingStoragePath('client-1', 'meeting-1', 'rec.mp4')).toBe('client-1/meeting-1-rec.mp4');
  });

  it('buildClientContractStoragePath keys on client_id first', () => {
    expect(buildClientContractStoragePath('client-1', 'contract-1', 'contract.pdf')).toBe('client-1/contract-1-contract.pdf');
  });

  it('buildClientRenewalPaymentStoragePath includes the kind segment', () => {
    expect(buildClientRenewalPaymentStoragePath('client-1', 'payment-1', 'screenshot', 'proof.png')).toBe(
      'client-1/payment-1-screenshot-proof.png'
    );
    expect(buildClientRenewalPaymentStoragePath('client-1', 'payment-1', 'contract', 'new-contract.pdf')).toBe(
      'client-1/payment-1-contract-new-contract.pdf'
    );
  });

  it('buildBriefAttachmentStoragePath keys on brief_id first', () => {
    expect(buildBriefAttachmentStoragePath('brief-1', 'att-1', 'logo.png')).toBe('brief-1/att-1-logo.png');
  });

  it('buildClientAccessAttachmentStoragePath keys on client_id first', () => {
    expect(buildClientAccessAttachmentStoragePath('client-1', 'att-1', 'creds.txt')).toBe('client-1/att-1-creds.txt');
  });

  it('buildDailyLogAttachmentStoragePath keys on daily_log_id first', () => {
    expect(buildDailyLogAttachmentStoragePath('log-1', 'att-1', 'photo.jpg')).toBe('log-1/att-1-photo.jpg');
  });

  it('buildReportImageStoragePath keys on report_id first', () => {
    expect(buildReportImageStoragePath('report-1', 'img-1', 'chart.png')).toBe('report-1/img-1-chart.png');
  });
});

const user = (overrides: Partial<UserRecord>): UserRecord => ({ id: 'viewer', role: 'sales', ...overrides }) as UserRecord;
const client = (overrides: Partial<ClientRecord>): ClientRecord => ({ id: 'client', ...overrides }) as ClientRecord;
const campaign = (overrides: Partial<CampaignRecord>): CampaignRecord => ({ id: 'camp', client_id: 'client', ...overrides }) as CampaignRecord;
const task = (overrides: Partial<TaskRecord>): TaskRecord => ({ id: 'task', client_id: 'client', ...overrides }) as TaskRecord;

describe('isClientAccessibleUnderRLS — branches independent of seeded in-memory data', () => {
  it('a null viewer (service/system context) sees everything', () => {
    expect(isClientAccessibleUnderRLS(null, client({}))).toBe(true);
  });

  it('sales sees only clients they personally registered (sales_owner_id)', () => {
    expect(isClientAccessibleUnderRLS(user({ role: 'sales', id: 'sales-1' }), client({ sales_owner_id: 'sales-1' }))).toBe(true);
    expect(isClientAccessibleUnderRLS(user({ role: 'sales', id: 'sales-1' }), client({ sales_owner_id: 'sales-2' }))).toBe(false);
  });

  it('executive/head_of_technical/am_team_lead/seo_team_lead/social_media_team_lead see every client', () => {
    (['executive', 'head_of_technical', 'am_team_lead', 'seo_team_lead', 'social_media_team_lead'] as const).forEach((role) => {
      expect(isClientAccessibleUnderRLS(user({ role }), client({ sales_owner_id: 'someone-else' }))).toBe(true);
    });
  });

  it('am_agent sees only their own assigned client', () => {
    expect(isClientAccessibleUnderRLS(user({ role: 'am_agent', id: 'am-1' }), client({ am_agent_id: 'am-1' }))).toBe(true);
    expect(isClientAccessibleUnderRLS(user({ role: 'am_agent', id: 'am-1' }), client({ am_agent_id: 'am-2' }))).toBe(false);
  });
});

describe('isCampaignAccessibleUnderRLS — branches independent of seeded in-memory data', () => {
  it('a null viewer sees everything', () => {
    expect(isCampaignAccessibleUnderRLS(null, campaign({}))).toBe(true);
  });

  it('sales has strictly no access to any campaign', () => {
    expect(isCampaignAccessibleUnderRLS(user({ role: 'sales' }), campaign({}))).toBe(false);
  });

  it('executive/head_of_technical/am_team_lead/media_buying_team_lead see every campaign', () => {
    (['executive', 'head_of_technical', 'am_team_lead', 'media_buying_team_lead'] as const).forEach((role) => {
      expect(isCampaignAccessibleUnderRLS(user({ role }), campaign({}))).toBe(true);
    });
  });

  it('an unrecognized/agent role with no explicit branch is denied by default', () => {
    expect(isCampaignAccessibleUnderRLS(user({ role: 'graphic_designer' }), campaign({}))).toBe(false);
  });
});

describe('isTaskAccessibleUnderRLS — branches independent of seeded in-memory data', () => {
  it('a null viewer sees everything', () => {
    expect(isTaskAccessibleUnderRLS(null, task({}))).toBe(true);
  });

  it('sales has strictly no access to any task', () => {
    expect(isTaskAccessibleUnderRLS(user({ role: 'sales' }), task({}))).toBe(false);
  });

  it('executive/head_of_technical see every task', () => {
    expect(isTaskAccessibleUnderRLS(user({ role: 'executive' }), task({ created_by: 'someone-else' }))).toBe(true);
    expect(isTaskAccessibleUnderRLS(user({ role: 'head_of_technical' }), task({ created_by: 'someone-else' }))).toBe(true);
  });

  it('the task\'s creator can always see it, whatever their role', () => {
    expect(isTaskAccessibleUnderRLS(user({ role: 'graphic_designer', id: 'me' }), task({ created_by: 'me' }))).toBe(true);
  });

  it('the task\'s assignee can always see it, whatever their role', () => {
    expect(isTaskAccessibleUnderRLS(user({ role: 'graphic_designer', id: 'me' }), task({ assigned_to: 'me' }))).toBe(true);
  });

  it('an unrelated agent with no creator/assignee/team-lead/am_agent/marketing_manager match is denied', () => {
    expect(
      isTaskAccessibleUnderRLS(
        user({ role: 'graphic_designer', id: 'bystander' }),
        task({ created_by: 'someone-else', assigned_to: 'another-person' })
      )
    ).toBe(false);
  });

  it('a task with no parent and no matching rule is denied even at depth 0', () => {
    expect(
      isTaskAccessibleUnderRLS(user({ role: 'sales', id: 'bystander' }), task({ created_by: 'someone-else', parent_task_id: null }))
    ).toBe(false);
  });
});
