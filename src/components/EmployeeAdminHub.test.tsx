// @vitest-environment jsdom
import type { ComponentProps } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { EmployeeAdminHub } from './EmployeeAdminHub';
import type { UserRecord, ClientRecord, TaskRecord } from '../types/database';
import { getRoleInfo } from '../data/roles';

// New test file: EmployeeAdminHub.tsx (1211 lines) had no test at all. Unlike most other
// untested screens in this app it does NOT embed ClientDashboard, so it's fully testable without
// mocking a large child — this batch covers its real (unmocked) business logic: Add Employee form
// validation, the role-scoped employee lifecycle lists (pending/awaiting-setup/done/deactivated),
// the Manage Employees edit flow (including the role-change assignment warning), and the
// deactivate confirmation flow. Bulk CSV/Excel upload and the Roles & Departments admin modal are
// separate, still-untested surfaces noted for a later batch.

function user(overrides: Partial<UserRecord> = {}): UserRecord {
  return {
    id: 'u1',
    name: 'Sara Ahmed',
    email: 'sara@agency.com',
    role: 'am_agent',
    team: 'Account Management',
    auth_id: 'a1',
    ...overrides,
  } as UserRecord;
}

function baseProps(overrides: Partial<ComponentProps<typeof EmployeeAdminHub>> = {}) {
  return {
    currentUser: user({ id: 'exec1', role: 'executive' }),
    users: [] as UserRecord[],
    clients: [] as ClientRecord[],
    tasks: [] as TaskRecord[],
    onAddEmployee: vi.fn().mockResolvedValue(undefined),
    onUpdateEmployee: vi.fn().mockResolvedValue(undefined),
    onDeactivateEmployee: vi.fn().mockResolvedValue(undefined),
    onSendInvitation: vi.fn().mockResolvedValue({ actionLink: 'https://example.com/invite', authId: 'auth1', wasNewAccount: true }),
    onConfirmPortalEntry: vi.fn().mockResolvedValue(undefined),
    onCustomRolesDataChanged: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
}

function renderHub(overrides: Partial<ComponentProps<typeof EmployeeAdminHub>> = {}) {
  return render(<EmployeeAdminHub {...baseProps(overrides)} />);
}

describe('EmployeeAdminHub — Add Employee form (executive/head_of_technical only)', () => {
  it('is not shown at all to a team lead viewer', () => {
    renderHub({ currentUser: user({ id: 'lead1', role: 'am_team_lead', team: 'Account Management' }) });
    expect(screen.queryByText('Add Employee')).not.toBeInTheDocument();
  });

  it('rejects an empty name and an invalid email without calling onAddEmployee', () => {
    const onAddEmployee = vi.fn();
    const { container } = renderHub({ onAddEmployee });
    // fireEvent.click on the submit <button> would be blocked by jsdom's own HTML5 "required"
    // constraint validation before handleSubmit ever runs — dispatching the submit event
    // directly on the <form> bypasses that and exercises this component's own validation.
    const form = container.querySelector('form')!;

    fireEvent.submit(form);
    expect(screen.getByText("Please enter the employee's name.")).toBeInTheDocument();
    expect(onAddEmployee).not.toHaveBeenCalled();

    fireEvent.change(screen.getByPlaceholderText('e.g. Fatima Al-Sayed'), { target: { value: 'Omar Khaled' } });
    fireEvent.change(screen.getByPlaceholderText('name@agency.com'), { target: { value: 'not-an-email' } });
    fireEvent.submit(form);
    expect(screen.getByText('Please enter a valid email address.')).toBeInTheDocument();
    expect(onAddEmployee).not.toHaveBeenCalled();
  });

  it('rejects an email that already belongs to an existing employee', () => {
    const onAddEmployee = vi.fn();
    renderHub({ users: [user({ email: 'taken@agency.com' })], onAddEmployee });

    fireEvent.change(screen.getByPlaceholderText('e.g. Fatima Al-Sayed'), { target: { value: 'Omar Khaled' } });
    fireEvent.change(screen.getByPlaceholderText('name@agency.com'), { target: { value: 'TAKEN@agency.com' } });
    const submitButtons = screen.getAllByRole('button').filter((b) => b.getAttribute('type') === 'submit');
    fireEvent.click(submitButtons[0]);

    expect(screen.getByText('An employee with this email already exists.')).toBeInTheDocument();
    expect(onAddEmployee).not.toHaveBeenCalled();
  });

  it('submits a valid new employee, trimming/lowercasing the email and clearing the form', async () => {
    const onAddEmployee = vi.fn().mockResolvedValue(undefined);
    renderHub({ onAddEmployee });

    fireEvent.change(screen.getByPlaceholderText('e.g. Fatima Al-Sayed'), { target: { value: '  Omar Khaled  ' } });
    fireEvent.change(screen.getByPlaceholderText('name@agency.com'), { target: { value: '  Omar@Agency.com  ' } });
    const submitButtons = screen.getAllByRole('button').filter((b) => b.getAttribute('type') === 'submit');
    fireEvent.click(submitButtons[0]);

    expect(onAddEmployee).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'Omar Khaled', email: 'omar@agency.com', role: 'am_agent' })
    );
    expect(await screen.findByText(/added as a pending employee/)).toBeInTheDocument();
  });
});

describe('EmployeeAdminHub — employee lifecycle lists', () => {
  it('lists a pending (no auth_id) employee under Pending Employees with a Send Invitation action', () => {
    const users = [user({ id: 'p1', name: 'Pending Person', auth_id: null })];
    renderHub({ users });
    expect(screen.getByText('Pending Employees (1)')).toBeInTheDocument();
    expect(screen.getByText('Pending Person')).toBeInTheDocument();
    expect(screen.getByText('Send Invitation')).toBeInTheDocument();
  });

  it('lists an active employee with no confirmed portal entry under Awaiting Setup, with a Mark Done action', () => {
    const users = [user({ id: 'a1', name: 'Awaiting Person', auth_id: 'auth-a1', portal_entry_confirmed_at: null })];
    renderHub({ users });
    expect(screen.getByText('Awaiting Setup (1)')).toBeInTheDocument();
    // Also appears in the Manage Employees list below (same active employee) — just confirm
    // this section rendered it at all, and that its own action is present.
    expect(screen.getAllByText('Awaiting Person').length).toBeGreaterThan(0);
    expect(screen.getByText('Mark Done')).toBeInTheDocument();
  });

  it('lists an employee with a confirmed portal entry under Done', () => {
    const users = [user({ id: 'd1', name: 'Done Person', auth_id: 'auth-d1', portal_entry_confirmed_at: '2026-12-01T00:00:00Z' })];
    renderHub({ users });
    expect(screen.getByText('Done (1)')).toBeInTheDocument();
    expect(screen.getAllByText('Done Person').length).toBeGreaterThan(0);
  });

  it('lists a deactivated employee separately, visually distinct, with no edit/deactivate actions', () => {
    const users = [user({ id: 'x1', name: 'Gone Person', deactivated_at: '2026-01-01T00:00:00Z' })];
    renderHub({ users, currentUser: user({ id: 'exec1', role: 'executive' }) });
    expect(screen.getByText('Deactivated Employees (1)')).toBeInTheDocument();
    expect(screen.getByText('Gone Person')).toBeInTheDocument();
    expect(screen.queryByTitle('Edit')).not.toBeInTheDocument();
  });
});

describe('EmployeeAdminHub — role-scoped Manage Employees list', () => {
  it('shows a team lead only their own department\'s employees (team match, manager match, or self)', () => {
    const users = [
      user({ id: 'lead1', name: 'AM Lead', role: 'am_team_lead', team: 'Account Management', auth_id: 'auth-lead1' }),
      user({ id: 'agent1', name: 'Nadia AM', role: 'am_agent', team: 'Account Management', auth_id: 'auth-agent1' }),
      user({ id: 'seoagent', name: 'Hossam SEO', role: 'seo_agent', team: 'SEO', auth_id: 'auth-seo1' }),
    ];
    renderHub({ users, currentUser: user({ id: 'lead1', role: 'am_team_lead', team: 'Account Management' }) });

    expect(screen.getByText('Manage Employees (2)')).toBeInTheDocument();
    expect(screen.getByText('Nadia AM')).toBeInTheDocument();
    expect(screen.queryByText('Hossam SEO')).not.toBeInTheDocument();
  });

  it('shows executive every active employee company-wide', () => {
    const users = [
      user({ id: 'agent1', name: 'Nadia AM', role: 'am_agent', team: 'Account Management', auth_id: 'auth-agent1' }),
      user({ id: 'seoagent', name: 'Hossam SEO', role: 'seo_agent', team: 'SEO', auth_id: 'auth-seo1' }),
    ];
    renderHub({ users, currentUser: user({ id: 'exec1', role: 'executive' }) });
    expect(screen.getByText('Manage Employees (2)')).toBeInTheDocument();
  });

  it('only shows Edit/Deactivate actions for an employee canManageEmployee allows', () => {
    const users = [
      user({ id: 'agent1', name: 'Nadia AM', role: 'am_agent', team: 'Account Management', auth_id: 'auth-agent1' }),
      user({ id: 'seoagent', name: 'Hossam SEO', role: 'seo_agent', team: 'SEO', auth_id: 'auth-seo1' }),
    ];
    // A seo_team_lead manages seo_agent but not am_agent — even though both show up for an
    // executive, an am_team_lead viewer would see neither here (different test, same gate).
    renderHub({ users, currentUser: user({ id: 'exec1', role: 'executive' }) });
    expect(screen.getAllByTitle('Edit')).toHaveLength(2);
  });
});

describe('EmployeeAdminHub — edit flow with role-change warning', () => {
  it('edits name/email directly and saves via onUpdateEmployee when the role is unchanged', async () => {
    const onUpdateEmployee = vi.fn().mockResolvedValue(undefined);
    const users = [user({ id: 'agent1', name: 'Nadia AM', email: 'nadia@agency.com', auth_id: 'auth-agent1' })];
    renderHub({ users, onUpdateEmployee });

    fireEvent.click(screen.getByTitle('Edit'));
    const nameInput = screen.getByDisplayValue('Nadia AM');
    fireEvent.change(nameInput, { target: { value: 'Nadia Al-Am' } });
    fireEvent.click(screen.getByText('Save'));

    expect(onUpdateEmployee).toHaveBeenCalledWith('agent1', expect.objectContaining({ name: 'Nadia Al-Am' }));
  });

  it('warns before saving a role change for an employee with live assignments, then saves on the second click', async () => {
    const onUpdateEmployee = vi.fn().mockResolvedValue(undefined);
    const users = [user({ id: 'agent1', name: 'Nadia AM', role: 'am_agent', auth_id: 'auth-agent1' })];
    const clients = [{ id: 'c1', name: 'Natural Glow', status: 'active', am_agent_id: 'agent1' } as ClientRecord];
    renderHub({ users, clients, onUpdateEmployee, currentUser: user({ id: 'exec1', role: 'executive' }) });

    fireEvent.click(screen.getByTitle('Edit'));
    const row = document.getElementById('manage-employee-agent1')!;
    fireEvent.change(within(row).getByDisplayValue('Account Manager (AM)'), { target: { value: 'seo_agent' } });
    fireEvent.click(screen.getByText('Save'));

    expect(screen.getByText(/1 active client assignment/)).toBeInTheDocument();
    expect(onUpdateEmployee).not.toHaveBeenCalled();

    fireEvent.click(screen.getByText('Confirm & Save'));
    expect(onUpdateEmployee).toHaveBeenCalledWith('agent1', expect.objectContaining({ role: 'seo_agent' }));
  });
});

describe('EmployeeAdminHub — deactivate flow', () => {
  it('asks for confirmation before deactivating, and calls onDeactivateEmployee only on confirm', async () => {
    const onDeactivateEmployee = vi.fn().mockResolvedValue(undefined);
    const users = [user({ id: 'agent1', name: 'Nadia AM', auth_id: 'auth-agent1' })];
    renderHub({ users, onDeactivateEmployee });

    fireEvent.click(screen.getByTitle('Deactivate'));
    expect(screen.getByText(/Deactivate Nadia AM\?/)).toBeInTheDocument();
    expect(onDeactivateEmployee).not.toHaveBeenCalled();

    fireEvent.click(screen.getByText('Confirm Deactivate'));
    expect(onDeactivateEmployee).toHaveBeenCalledWith('agent1');
  });

  it('never shows a Deactivate action for a viewer\'s own row', () => {
    const users = [user({ id: 'exec1', name: 'Boss Executive', role: 'executive', auth_id: 'auth-exec1' })];
    renderHub({ users, currentUser: user({ id: 'exec1', role: 'executive' }) });
    expect(screen.queryByTitle('Deactivate')).not.toBeInTheDocument();
  });
});

describe('EmployeeAdminHub — Bulk Upload (CSV)', () => {
  function csvFile(csv: string) {
    return new File([csv], 'employees.csv', { type: 'text/csv' });
  }

  function selectBulkFile(container: HTMLElement, file: File) {
    fireEvent.click(screen.getByText('Bulk Upload (CSV / Excel)'));
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [file] } });
  }

  it('processes every row independently: missing name, bad email, bad role, duplicate email (existing + in-file), bad capacity, and a real add', async () => {
    const onAddEmployee = vi.fn().mockResolvedValue(undefined);
    const users = [user({ id: 'existing1', email: 'taken@agency.com' })];
    const { container } = renderHub({ users, onAddEmployee });

    const csv = [
      'name,email,role,team,manager_id,capacity_limit',
      ',missing-name@agency.com,am_agent,,,',
      'Bad Email,not-an-email,am_agent,,,',
      'Bad Role,badrole@agency.com,not_a_real_role,,,',
      'Already Exists,TAKEN@agency.com,am_agent,,,',
      'First Of Pair,pair@agency.com,am_agent,,,',
      'Second Of Pair,pair@agency.com,am_agent,,,',
      'Bad Capacity,badcap@agency.com,am_agent,,,not-a-number',
      'Good Row,good@agency.com,am_agent,Account Management,,5',
    ].join('\n');

    selectBulkFile(container, csvFile(csv));

    // Results table fills in live, row by row, as each async insert resolves — wait for the
    // final summary line rather than any single row.
    // "First Of Pair" is itself a valid, never-before-seen row, so it is actually added — only
    // its *second* occurrence ("Second Of Pair") gets skipped as a duplicate. So 2 rows are
    // added (First Of Pair + Good Row) and 6 are skipped.
    expect(await screen.findByText('2 added')).toBeInTheDocument();
    expect(screen.getByText('6 skipped')).toBeInTheDocument();
    expect(screen.getByText('0 failed')).toBeInTheDocument();

    expect(screen.getByText('Missing name')).toBeInTheDocument();
    expect(screen.getByText('Missing or invalid email')).toBeInTheDocument();
    expect(screen.getByText('Invalid role "not_a_real_role"')).toBeInTheDocument();
    // Both the pre-existing employee's email and the second occurrence within the file itself
    // are reported as duplicates (two separate rows hit this reason).
    expect(screen.getAllByText('Duplicate email').length).toBe(2);
    expect(screen.getByText('capacity_limit is not a number')).toBeInTheDocument();

    expect(onAddEmployee).toHaveBeenCalledTimes(2);
    expect(onAddEmployee).toHaveBeenCalledWith({
      name: 'First Of Pair',
      email: 'pair@agency.com',
      role: 'am_agent',
      team: getRoleInfo('am_agent').team,
      manager_id: null,
      capacity_limit: null,
    });
    expect(onAddEmployee).toHaveBeenCalledWith({
      name: 'Good Row',
      email: 'good@agency.com',
      role: 'am_agent',
      team: 'Account Management',
      manager_id: null,
      capacity_limit: 5,
    });
  });

  it('reports a row as failed (not fatal to the rest of the file) when onAddEmployee rejects for that row', async () => {
    const onAddEmployee = vi.fn().mockRejectedValue(new Error('Server said no'));
    const { container } = renderHub({ onAddEmployee });

    const csv = ['name,email,role', 'Will Fail,fail@agency.com,am_agent'].join('\n');
    selectBulkFile(container, csvFile(csv));

    expect(await screen.findByText('1 failed')).toBeInTheDocument();
    expect(screen.getByText('Server said no')).toBeInTheDocument();
    expect(screen.getByText('0 added')).toBeInTheDocument();
  });

  it('shows a file-level error and no results table for a file with no data rows', async () => {
    const { container } = renderHub();
    const csv = 'name,email,role\n';
    selectBulkFile(container, csvFile(csv));

    expect(await screen.findByText('That file has no data rows.')).toBeInTheDocument();
    expect(screen.queryByText(/added$/)).not.toBeInTheDocument();
  });
});
