import { describe, expect, it } from 'vitest';
import {
  collectClientReportSources,
  collectEmployeeReportSources,
  composeInitialReportContent,
  dedupeIdenticalWorkLogs,
} from './reportDraftSources';
import type { DailyLogRecord, ExtraNoteRecord, TaskAssigneeRecord, TaskRecord } from '../types/database';

// Ported from scripts/checkReportDraftSources.ts, as part of the project's testing-strategy
// plan. Covers reportDraftSources.ts: client/employee source scoping (client id, subject id,
// authorized-client modes), Friday exclusion from the report period, linked-task evidence
// (creative design/video classification, completion-in-period, current-assignee context),
// composed-report text presentation (no date/name prefixes, no "Task evidence ledger" section),
// and exact-content work-log dedupe — the auto_task-log-plus-same-day-manual-duplicate case that
// dedupeReportSourceReferences alone (different ids) can't catch.

const period = { startInclusive: '2026-10-10', endExclusive: '2026-10-17' };

const dailyLogs: DailyLogRecord[] = [
  { id: 'a', user_id: 'u1', client_id: 'c1', date: '2026-10-10', summary_text: 'Saturday design work', linked_task_ids: ['design', 'video', 'design'] },
  { id: 'a', user_id: 'u1', client_id: 'c1', date: '2026-10-10', summary_text: 'duplicate', linked_task_ids: ['design'] },
  { id: 'b', user_id: 'u2', client_id: 'c1', date: '2026-10-15', summary_text: 'Thursday work', linked_task_ids: ['other-user-task'] },
  { id: 'c', user_id: 'u1', client_id: 'c1', date: '2026-10-16', summary_text: 'Friday excluded', linked_task_ids: ['friday-task'] },
  { id: 'd', user_id: 'u1', client_id: 'c2', date: '2026-10-12', summary_text: 'Other client', linked_task_ids: ['video'] },
];

const extraNotes: ExtraNoteRecord[] = [
  { id: 'a', user_id: 'u1', date: '2026-10-12', note_text: 'Employee note', category: null },
  { id: 'n2', user_id: 'u2', date: '2026-10-12', note_text: 'Other employee', category: null },
];

const task = (overrides: Partial<TaskRecord>): TaskRecord => ({
  id: 'task',
  client_id: 'c1',
  title: 'Task',
  description: '',
  assigned_to: 'u1',
  created_by: 'lead',
  team: 'Creative & Design',
  status: 'in_progress',
  due_date: '2026-10-15',
  priority: 'medium',
  ...overrides,
});

const tasks: TaskRecord[] = [
  task({ id: 'design', title: 'Homepage banner design', task_type_other: 'Graphic design', status: 'completed', completed_at: '2026-10-14T10:00:00Z' }),
  task({ id: 'video', title: 'Product reel', description: 'Video montage', team: 'Video Production', assigned_to: null }),
  task({ id: 'assigned-only', title: 'Assigned poster', description: 'Graphic design' }),
  task({ id: 'other-user-task', title: 'Other employee poster', description: 'Graphic design', assigned_to: 'u2' }),
  task({ id: 'friday-task', title: 'Friday video', description: 'Video edit' }),
];

const taskAssignees: TaskAssigneeRecord[] = [
  { task_id: 'design', user_id: 'u1' },
  { task_id: 'assigned-only', user_id: 'u1' },
  { task_id: 'video', user_id: 'u2' },
];

describe('collectClientReportSources', () => {
  it('scopes to the client and dedupes identical-id daily logs, within the period', () => {
    const client = collectClientReportSources(dailyLogs, 'c1', period);
    expect(client.dailyLogs.map((row) => row.id).join(',')).toBe('a,b');
  });
});

describe('collectEmployeeReportSources — default (own-tasks) scope', () => {
  const employee = collectEmployeeReportSources(dailyLogs, extraNotes, tasks, taskAssignees, 'u1', period);

  it('scopes daily logs to the subject, across clients, within the period (Friday excluded)', () => {
    expect(employee.dailyLogs.map((row) => row.id).join(',')).toBe('a,d');
  });

  it('scopes extra notes to the subject', () => {
    expect(employee.extraNotes.map((row) => row.id).join(',')).toBe('a');
  });

  it('includes only linked tasks with real evidence, excluding assigned-only/other-user/Friday tasks', () => {
    expect(employee.tasks.map((row) => row.task.id).join(',')).toBe('design,video');
  });

  it('classifies creative task work kind correctly (design vs. video)', () => {
    expect(employee.tasks[0].workKind).toBe('design');
    expect(employee.tasks[1].workKind).toBe('video');
  });

  it('flags completion-in-period accurately, not overstated or missed', () => {
    expect(employee.tasks[0].completionInPeriod).toBe(true);
    expect(employee.tasks[1].completionInPeriod).toBe(false);
  });

  it('flags current-assignee context accurately', () => {
    expect(employee.tasks[0].subjectIsCurrentAssignee).toBe(true);
    expect(employee.tasks[1].subjectIsCurrentAssignee).toBe(false);
  });
});

describe('collectEmployeeReportSources — authorized-client modes', () => {
  it('selected_clients mode scopes to only the listed client, no leakage', () => {
    const selectedClient = collectEmployeeReportSources(dailyLogs, extraNotes, tasks, taskAssignees, 'u1', period, {
      mode: 'selected_clients',
      clientIds: ['c1'],
    });
    expect(selectedClient.dailyLogs.map((row) => row.id).join(',')).toBe('a');
    expect(selectedClient.extraNotes).toHaveLength(0);
    expect(selectedClient.tasks.map((row) => row.task.id).join(',')).toBe('design,video');
  });

  it('all_clients mode still honors the authorized client list', () => {
    const allAuthorizedClients = collectEmployeeReportSources(dailyLogs, extraNotes, tasks, taskAssignees, 'u1', period, {
      mode: 'all_clients',
      clientIds: ['c2'],
    });
    expect(allAuthorizedClients.dailyLogs.map((row) => row.id).join(',')).toBe('d');
    expect(allAuthorizedClients.extraNotes).toHaveLength(0);
    expect(allAuthorizedClients.tasks.map((row) => row.task.id).join(',')).toBe('video');
  });
});

describe('composeInitialReportContent', () => {
  const client = collectClientReportSources(dailyLogs, 'c1', period);
  const employee = collectEmployeeReportSources(dailyLogs, extraNotes, tasks, taskAssignees, 'u1', period);

  it('client-scope content includes the manual note and excludes employee-only sections', () => {
    const clientContent = composeInitialReportContent(
      'client',
      client.dailyLogs,
      [],
      [],
      'Manual client note',
      new Map([['u1', 'One'], ['u2', 'Two']]),
      false
    );
    expect(clientContent).toContain('Manual client note');
    expect(clientContent).not.toContain('Extra Note');
    expect(clientContent).not.toContain('Task evidence');
  });

  it('employee/creative content reports design and video counts', () => {
    const creativeContent = composeInitialReportContent(
      'employee',
      employee.dailyLogs,
      employee.extraNotes,
      employee.tasks,
      '',
      new Map([['u1', 'One']]),
      true
    );
    expect(creativeContent).toContain('Design tasks evidenced by linked work logs: 1');
    expect(creativeContent).toContain('Video tasks evidenced by linked work logs: 1');
  });

  it('never composes a "Task evidence ledger" section into new reports (removed by request)', () => {
    const creativeContent = composeInitialReportContent(
      'employee',
      employee.dailyLogs,
      employee.extraNotes,
      employee.tasks,
      '',
      new Map([['u1', 'One']]),
      true
    );
    expect(creativeContent).not.toContain('Task evidence ledger');
    expect(creativeContent).not.toContain('Homepage banner design');
  });

  it('client-scope work log lines are plain text, no date prefix and no employee-name prefix', () => {
    const clientContent = composeInitialReportContent(
      'client',
      client.dailyLogs,
      [],
      [],
      'Manual client note',
      new Map([['u1', 'One'], ['u2', 'Two']]),
      false
    );
    expect(clientContent).toContain('Saturday design work');
    expect(clientContent).not.toContain('One: Saturday design work');
    expect(clientContent).not.toContain('2026-10-10 —');
  });

  it('employee-scope work log lines do not repeat the subject\'s name on every line', () => {
    const creativeContent = composeInitialReportContent(
      'employee',
      employee.dailyLogs,
      employee.extraNotes,
      employee.tasks,
      '',
      new Map([['u1', 'One']]),
      true
    );
    expect(creativeContent).toContain('Saturday design work');
    expect(creativeContent).not.toContain('One: Saturday design work');
  });
});

describe('exact-content work-log dedupe (auto_task log + same-day manual duplicate)', () => {
  // Two DIFFERENT ids (never caught by dedupeReportSourceReferences, which only collapses the
  // SAME id appearing twice), same user/client/day, byte-identical text once trimmed — the known
  // case being a task's auto_task daily_log plus a same-day manual entry for that same task. Only
  // an exact match collapses; a merely-similar line stays untouched.
  const exactDupeLogs: DailyLogRecord[] = [
    { id: 'manual1', user_id: 'u1', client_id: 'c1', date: '2026-10-11', summary_text: 'نشر استوري انستجرام', linked_task_ids: [] },
    { id: 'auto1', user_id: 'u1', client_id: 'c1', date: '2026-10-11', summary_text: '  نشر استوري انستجرام  ', linked_task_ids: ['t1'] },
    { id: 'similar1', user_id: 'u1', client_id: 'c1', date: '2026-10-11', summary_text: 'نشر استوري انستجرام ثاني', linked_task_ids: [] },
    { id: 'other-day', user_id: 'u1', client_id: 'c1', date: '2026-10-12', summary_text: 'نشر استوري انستجرام', linked_task_ids: [] },
  ];

  it('collapses exactly one of manual1/auto1, leaving similar1 and other-day untouched', () => {
    const clientResult = collectClientReportSources(exactDupeLogs, 'c1', period);
    const ids = clientResult.dailyLogs.map((row) => row.id);
    expect(ids).toHaveLength(3);
    expect(ids).toContain('similar1');
    expect(ids).toContain('other-day');
    expect(ids.includes('manual1')).not.toBe(ids.includes('auto1'));
  });

  it('dedupeIdenticalWorkLogs keeps only the first occurrence per key, in order', () => {
    const deduped = dedupeIdenticalWorkLogs(
      [
        { k: 'a', v: 1 },
        { k: 'a', v: 2 },
        { k: 'b', v: 3 },
      ],
      (item) => item.k
    );
    expect(deduped).toHaveLength(2);
    expect(deduped[0].v).toBe(1);
    expect(deduped[1].v).toBe(3);
  });
});
