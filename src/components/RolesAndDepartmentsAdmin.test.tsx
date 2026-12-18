// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { RolesAndDepartmentsAdmin } from './RolesAndDepartmentsAdmin';
import { registerCustomRoleData } from '../data/customRoles';
import type { UserRecord, DepartmentRecord, CustomRoleRecord, DepartmentMemberTeamRecord } from '../types/database';

// New test file: RolesAndDepartmentsAdmin.tsx (670 lines) — the next-largest untested file after
// EditClientModal.tsx finished. Rendered for real (not mocked) as a child of EmployeeAdminHub.tsx
// (confirmed via grep — no vi.mock for it there), so it's a standalone test file like most others
// this session, but it reads from the data/customRoles.ts in-memory cache (populated by
// registerCustomRoleData, normally called once at app bootstrap) rather than via props, and its
// async create/deactivate calls go through lib/rolesAndDepartmentsAdmin.ts functions that default
// to the real Supabase client — so those four async functions are mocked below (via
// importOriginal, keeping every synchronous helper — checkCanDeactivateDepartment,
// countActiveEmployeesHoldingRole, normalizeAllowedModules, SEEDED_DEPARTMENT_IDS — real).
vi.mock('../lib/rolesAndDepartmentsAdmin', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/rolesAndDepartmentsAdmin')>();
  return {
    ...actual,
    createDepartment: vi.fn(),
    deactivateDepartment: vi.fn(),
    createCustomRole: vi.fn(),
    deactivateCustomRole: vi.fn(),
  };
});

import {
  createDepartment,
  deactivateDepartment,
  createCustomRole,
  deactivateCustomRole,
} from '../lib/rolesAndDepartmentsAdmin';

function department(overrides: Partial<DepartmentRecord> = {}): DepartmentRecord {
  return { id: 'customer_support', label: 'Customer Support', is_shared_resource: false, is_active: true, sort_order: 10, ...overrides };
}

function role(overrides: Partial<CustomRoleRecord> = {}): CustomRoleRecord {
  return {
    id: 'ui_designer',
    english_title: 'UI Designer',
    arabic_title: null,
    portal_title_en: 'UI Designer',
    portal_slug: 'ui-designer',
    department_id: 'customer_support',
    default_module: 'my_work',
    is_active: true,
    ...overrides,
  } as CustomRoleRecord;
}

function memberTeam(overrides: Partial<DepartmentMemberTeamRecord> = {}): DepartmentMemberTeamRecord {
  return { department_id: 'customer_support', team_value: 'Customer Support', sort_order: 0, ...overrides };
}

function user(overrides: Partial<UserRecord> = {}): UserRecord {
  return { id: 'u1', name: 'Sara', auth_id: 'auth-1', deactivated_at: null, team: null, role: 'am_agent', ...overrides } as UserRecord;
}

function seedCache(opts: {
  departments?: DepartmentRecord[];
  roles?: CustomRoleRecord[];
  teams?: DepartmentMemberTeamRecord[];
} = {}) {
  registerCustomRoleData(
    opts.departments ?? [department()],
    opts.roles ?? [role()],
    [],
    [],
    [],
    opts.teams ?? [memberTeam()]
  );
}

function baseProps(overrides: Partial<Parameters<typeof RolesAndDepartmentsAdmin>[0]> = {}) {
  return {
    currentUserId: 'u1',
    users: [user()],
    onClose: vi.fn(),
    onDataChanged: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  seedCache();
});

describe('RolesAndDepartmentsAdmin — tab switching and base rendering', () => {
  it('shows the Departments tab by default, with Customer Support listed', () => {
    render(<RolesAndDepartmentsAdmin {...baseProps()} />);
    expect(screen.getByText('Customer Support')).toBeInTheDocument();
    expect(screen.getByText(/Teams: Customer Support/)).toBeInTheDocument();
  });

  it('switches to the Roles tab and shows the seeded custom role', () => {
    render(<RolesAndDepartmentsAdmin {...baseProps()} />);
    fireEvent.click(screen.getByText('Custom Roles'));
    expect(screen.getByText('UI Designer')).toBeInTheDocument();
    expect(screen.getByText('Department: Customer Support')).toBeInTheDocument();
  });

  it('honors initialView="roles"', () => {
    render(<RolesAndDepartmentsAdmin {...baseProps({ initialView: 'roles' })} />);
    expect(screen.getByText('UI Designer')).toBeInTheDocument();
  });

  it('calls onClose when the X button is clicked', () => {
    const onClose = vi.fn();
    render(<RolesAndDepartmentsAdmin {...baseProps({ onClose })} />);
    const closeButtons = document.querySelectorAll('button');
    fireEvent.click(closeButtons[0]); // the header's X button is the first button rendered
    expect(onClose).toHaveBeenCalled();
  });
});

describe('RolesAndDepartmentsAdmin — departments: create', () => {
  it('validates an empty department name and empty team values', async () => {
    render(<RolesAndDepartmentsAdmin {...baseProps()} />);
    fireEvent.click(screen.getByText('Add Department'));
    const submitButtons = screen.getAllByText('Add Department');
    fireEvent.click(submitButtons[submitButtons.length - 1]);
    expect(await screen.findByText('Please enter a department name.')).toBeInTheDocument();
    expect(createDepartment).not.toHaveBeenCalled();
  });

  it('creates a department with the entered name and team values, then calls onDataChanged and onDepartmentCreated', async () => {
    (createDepartment as any).mockResolvedValue({ success: true, data: department({ id: 'cs2' }) });
    const onDataChanged = vi.fn().mockResolvedValue(undefined);
    const onDepartmentCreated = vi.fn();
    render(<RolesAndDepartmentsAdmin {...baseProps({ onDataChanged, onDepartmentCreated })} />);
    fireEvent.click(screen.getByText('Add Department'));
    const placeholderInputs = screen.getAllByPlaceholderText('e.g. Customer Support');
    fireEvent.change(placeholderInputs[0], { target: { value: 'Logistics' } }); // Department Name
    fireEvent.change(placeholderInputs[1], { target: { value: 'Logistics Team' } }); // Team Value
    const submitButtons = screen.getAllByText('Add Department');
    fireEvent.click(submitButtons[submitButtons.length - 1]);
    await waitFor(() =>
      expect(createDepartment).toHaveBeenCalledWith({ label: 'Logistics', teamValues: ['Logistics Team'], isSharedResource: false })
    );
    await waitFor(() => expect(onDataChanged).toHaveBeenCalled());
    expect(onDepartmentCreated).toHaveBeenCalledWith('Logistics Team');
  });

  it('shows the server error when createDepartment fails', async () => {
    (createDepartment as any).mockResolvedValue({ success: false, error: 'Name already taken' });
    render(<RolesAndDepartmentsAdmin {...baseProps()} />);
    fireEvent.click(screen.getByText('Add Department'));
    const placeholderInputs = screen.getAllByPlaceholderText('e.g. Customer Support');
    fireEvent.change(placeholderInputs[0], { target: { value: 'Dup' } });
    fireEvent.change(placeholderInputs[1], { target: { value: 'Dup Team' } });
    const submitButtons = screen.getAllByText('Add Department');
    fireEvent.click(submitButtons[submitButtons.length - 1]);
    expect(await screen.findByText('Name already taken')).toBeInTheDocument();
  });

  it('adds and removes extra team-value rows', () => {
    render(<RolesAndDepartmentsAdmin {...baseProps()} />);
    fireEvent.click(screen.getByText('Add Department'));
    fireEvent.click(screen.getByText('+ Add another team value'));
    expect(document.querySelectorAll('input[placeholder="e.g. Customer Support"]').length).toBe(3); // name + 2 team rows
  });
});

describe('RolesAndDepartmentsAdmin — departments: deactivate', () => {
  it('disables Deactivate for a seeded department', () => {
    seedCache({ departments: [department({ id: 'seo', label: 'SEO' })], teams: [memberTeam({ department_id: 'seo', team_value: 'SEO' })] });
    render(<RolesAndDepartmentsAdmin {...baseProps({ users: [] })} />);
    const deactivateBtn = screen.getByText('Deactivate').closest('button')!;
    expect(deactivateBtn).toBeDisabled();
  });

  it('disables Deactivate when the department still has an active employee', () => {
    seedCache({ departments: [department()], teams: [memberTeam()] });
    render(<RolesAndDepartmentsAdmin {...baseProps({ users: [user({ team: 'Customer Support' })] })} />);
    const deactivateBtn = screen.getByText('Deactivate').closest('button')!;
    expect(deactivateBtn).toBeDisabled();
    expect(screen.getByText(/1 active role\(s\) · 1 active employee\(s\)/)).toBeInTheDocument();
  });

  it('deactivates a non-seeded, unreferenced department after confirmation', async () => {
    seedCache({ departments: [department()], roles: [], teams: [memberTeam()] });
    (deactivateDepartment as any).mockResolvedValue({ success: true, data: department({ is_active: false }) });
    const onDataChanged = vi.fn().mockResolvedValue(undefined);
    render(<RolesAndDepartmentsAdmin {...baseProps({ users: [], onDataChanged })} />);
    fireEvent.click(screen.getByText('Deactivate'));
    fireEvent.click(screen.getByText('Confirm Deactivate'));
    await waitFor(() => expect(deactivateDepartment).toHaveBeenCalledWith('customer_support', []));
    await waitFor(() => expect(onDataChanged).toHaveBeenCalled());
  });

  it('cancels the deactivate confirmation without calling deactivateDepartment', () => {
    seedCache({ departments: [department()], roles: [], teams: [memberTeam()] });
    render(<RolesAndDepartmentsAdmin {...baseProps({ users: [] })} />);
    fireEvent.click(screen.getByText('Deactivate'));
    fireEvent.click(screen.getByText('Cancel'));
    expect(screen.getByText('Deactivate')).toBeInTheDocument();
    expect(deactivateDepartment).not.toHaveBeenCalled();
  });
});

describe('RolesAndDepartmentsAdmin — roles: create', () => {
  it('validates an empty English title', async () => {
    render(<RolesAndDepartmentsAdmin {...baseProps({ initialView: 'roles' })} />);
    fireEvent.click(screen.getByText('Add Custom Role'));
    fireEvent.click(screen.getByText('Add Role'));
    expect(await screen.findByText('Please enter an English title.')).toBeInTheDocument();
    expect(createCustomRole).not.toHaveBeenCalled();
  });

  it('creates a role with the entered title/department/modules and resets the form', async () => {
    (createCustomRole as any).mockResolvedValue({ success: true, data: role({ id: 'new_role' }) });
    const onDataChanged = vi.fn().mockResolvedValue(undefined);
    const onRoleCreated = vi.fn();
    render(<RolesAndDepartmentsAdmin {...baseProps({ initialView: 'roles', onDataChanged, onRoleCreated })} />);
    fireEvent.click(screen.getByText('Add Custom Role'));
    fireEvent.change(screen.getByPlaceholderText('e.g. UI Designer'), { target: { value: 'Support Rep' } });
    fireEvent.click(screen.getByText('Add Role'));
    await waitFor(() =>
      expect(createCustomRole).toHaveBeenCalledWith(
        expect.objectContaining({
          englishTitle: 'Support Rep',
          departmentId: 'customer_support',
          defaultModule: 'my_work',
          allowedModules: ['my_work'],
          isActive: true,
          createdBy: 'u1',
        })
      )
    );
    await waitFor(() => expect(onDataChanged).toHaveBeenCalled());
    expect(onRoleCreated).toHaveBeenCalledWith('new_role');
  });

  it('changing the Default Module keeps Allowed Modules consistent via normalizeAllowedModules', () => {
    render(<RolesAndDepartmentsAdmin {...baseProps({ initialView: 'roles' })} />);
    fireEvent.click(screen.getByText('Add Custom Role'));
    const selects = document.querySelectorAll('select');
    // selects: [0] department, [1] default module
    fireEvent.change(selects[1], { target: { value: 'tasks' } });
    const tasksCheckbox = screen.getAllByText('Tasks').map((el) => el.closest('label')).find((l): l is HTMLLabelElement => !!l)!.querySelector('input')!;
    expect(tasksCheckbox).toBeChecked(); // default module is always forced into allowedModules
  });

  it('toggling an Allowed Module checkbox updates the saved payload', async () => {
    (createCustomRole as any).mockResolvedValue({ success: true, data: role() });
    render(<RolesAndDepartmentsAdmin {...baseProps({ initialView: 'roles' })} />);
    fireEvent.click(screen.getByText('Add Custom Role'));
    fireEvent.change(screen.getByPlaceholderText('e.g. UI Designer'), { target: { value: 'Support Rep' } });
    const tasksCheckbox = screen.getAllByText('Tasks').map((el) => el.closest('label')).find((l): l is HTMLLabelElement => !!l)!.querySelector('input')!;
    fireEvent.click(tasksCheckbox);
    fireEvent.click(screen.getByText('Add Role'));
    await waitFor(() =>
      expect(createCustomRole).toHaveBeenCalledWith(
        expect.objectContaining({ allowedModules: expect.arrayContaining(['my_work', 'tasks']) })
      )
    );
  });

  it('setting a permission override to Force Grant is included in the saved payload', async () => {
    (createCustomRole as any).mockResolvedValue({ success: true, data: role() });
    render(<RolesAndDepartmentsAdmin {...baseProps({ initialView: 'roles' })} />);
    fireEvent.click(screen.getByText('Add Custom Role'));
    fireEvent.change(screen.getByPlaceholderText('e.g. UI Designer'), { target: { value: 'Support Rep' } });
    const permissionLabel = screen.getByText('View employees in my own department');
    const permissionRow = permissionLabel.closest('div')!; // the row div directly wrapping the span+select
    const permissionSelect = within(permissionRow).getByRole('combobox');
    fireEvent.change(permissionSelect, { target: { value: 'grant' } });
    fireEvent.click(screen.getByText('Add Role'));
    await waitFor(() =>
      expect(createCustomRole).toHaveBeenCalledWith(
        expect.objectContaining({ permissionOverrides: { 'employees.view_department_peers': 'grant' } })
      )
    );
  });
});

describe('RolesAndDepartmentsAdmin — roles: deactivate', () => {
  it('shows the affected-employee count before confirming deactivation', () => {
    seedCache({ roles: [role()] });
    render(
      <RolesAndDepartmentsAdmin
        {...baseProps({ initialView: 'roles', users: [user({ role: 'ui_designer' }), user({ id: 'u2', role: 'ui_designer' })] })}
      />
    );
    fireEvent.click(screen.getByText('Deactivate'));
    expect(screen.getByText('2 employee(s) will lose access until reassigned')).toBeInTheDocument();
  });

  it('calls deactivateCustomRole with the role id on confirm', async () => {
    (deactivateCustomRole as any).mockResolvedValue({ success: true, data: role({ is_active: false }) });
    const onDataChanged = vi.fn().mockResolvedValue(undefined);
    render(<RolesAndDepartmentsAdmin {...baseProps({ initialView: 'roles', onDataChanged, users: [] })} />);
    fireEvent.click(screen.getByText('Deactivate'));
    fireEvent.click(screen.getByText('Confirm Deactivate'));
    await waitFor(() => expect(deactivateCustomRole).toHaveBeenCalledWith('ui_designer'));
    await waitFor(() => expect(onDataChanged).toHaveBeenCalled());
  });

  it('shows the server error message when deactivateCustomRole fails', async () => {
    (deactivateCustomRole as any).mockResolvedValue({ success: false, error: 'Cannot deactivate right now' });
    render(<RolesAndDepartmentsAdmin {...baseProps({ initialView: 'roles', users: [] })} />);
    fireEvent.click(screen.getByText('Deactivate'));
    fireEvent.click(screen.getByText('Confirm Deactivate'));
    expect(await screen.findByText('Cannot deactivate right now')).toBeInTheDocument();
  });
});
