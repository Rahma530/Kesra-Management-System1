import { createClient, SupabaseClient } from '@supabase/supabase-js';
import type {
  Database,
  UserRecord,
  UserRole,
  ClientRecord,
  CampaignRecord,
  TaskRecord,
  AssignmentRecord,
  TaskStatus,
  TaskPriority,
} from '../types/database';
import {
  INITIAL_USERS,
  INITIAL_CLIENTS,
  INITIAL_CAMPAIGNS,
  INITIAL_TASKS,
  INITIAL_ASSIGNMENTS,
} from '../data/initialData';
import { getRoleInfo } from '../data/roles';
import {
  getActiveCustomRole,
  getAllActiveCustomRoleIds,
  getCustomRoleDepartmentId,
  getCustomRoleDepartmentPeerIds,
  getSharedResourceCustomRoleIds,
  isSharedResourceCustomRole,
} from '../data/customRoles';
import { can } from './capabilities';

const DEFAULT_URL = 'https://placeholder-project.supabase.co';
const DEFAULT_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.e30.placeholder_anon_key';

// import.meta is always defined in an ES module, but import.meta.env — populated by Vite's own
// plugin — is not: a plain Node/tsx run (e.g. scripts/checkCustomRolesAndCapabilities.ts
// importing isEmployeeAccessibleUnderRLS/getAllowedEmployeeRolesUnderRLS below) has no Vite
// involved at all, so `import.meta.env` is undefined there and every read off it would throw at
// module load time. Falling back to {} makes every VITE_*/DEV read below resolve to undefined —
// exactly the "not configured" state this module already handles via isSupabaseConfigured() and
// the DEFAULT_URL/DEFAULT_KEY placeholders, so this changes nothing for the real Vite app build.
const viteEnv: Record<string, string | boolean | undefined> = (import.meta as any).env || {};

export function sanitizeSupabaseUrl(url?: string): string {
  if (!url || typeof url !== 'string') return DEFAULT_URL;
  let trimmed = url.trim();
  if (!trimmed || trimmed === 'MY_SUPABASE_URL' || trimmed === '""' || trimmed === "''") {
    return DEFAULT_URL;
  }
  if (!trimmed.startsWith('http://') && !trimmed.startsWith('https://')) {
    trimmed = `https://${trimmed}`;
  }
  try {
    const parsed = new URL(trimmed);
    if ((parsed.protocol === 'http:' || parsed.protocol === 'https:') && parsed.hostname) {
      return parsed.origin;
    }
  } catch {
    return DEFAULT_URL;
  }
  return DEFAULT_URL;
}

export function sanitizeSupabaseKey(key?: string): string {
  if (!key || typeof key !== 'string') return DEFAULT_KEY;
  const trimmed = key.trim();
  if (!trimmed || trimmed === 'MY_SUPABASE_ANON_KEY' || trimmed === '""' || trimmed === "''") {
    return DEFAULT_KEY;
  }
  return trimmed;
}

export const isSupabaseConfigured = (): boolean => {
  const rawUrl = viteEnv.VITE_SUPABASE_URL as string | undefined;
  const rawKey = viteEnv.VITE_SUPABASE_ANON_KEY as string | undefined;
  if (!rawUrl || !rawKey) return false;

  const cleanUrl = sanitizeSupabaseUrl(rawUrl);
  const cleanKey = sanitizeSupabaseKey(rawKey);

  if (cleanUrl === DEFAULT_URL || cleanKey === DEFAULT_KEY) return false;
  if (cleanUrl.includes('placeholder') || cleanKey.includes('placeholder')) return false;

  return true;
};

// Internal in-memory stores reflecting real-time updates and RLS source of truth
const inMemoryUsers: UserRecord[] = [...INITIAL_USERS];
const inMemoryClients: ClientRecord[] = [...INITIAL_CLIENTS];
const inMemoryCampaigns: CampaignRecord[] = [...INITIAL_CAMPAIGNS];
const inMemoryTasks: TaskRecord[] = [...INITIAL_TASKS];
const inMemoryAssignments: AssignmentRecord[] = [...INITIAL_ASSIGNMENTS];

// Replaces the contents of the in-memory stores above with caller-supplied fixture data, in
// place (so every closure that already captured one of these `const` array references — e.g.
// isClientAccessibleUnderRLS/isCampaignAccessibleUnderRLS/isTaskAccessibleUnderRLS below — sees
// the swap immediately). Exported only for unit tests to isolate scenarios (same convention as
// resetCustomRoleDataForTesting in data/customRoles.ts) — never called from app code. An omitted
// key leaves that store untouched.
export function __setInMemoryDataForTesting(data: {
  users?: UserRecord[];
  clients?: ClientRecord[];
  campaigns?: CampaignRecord[];
  tasks?: TaskRecord[];
  assignments?: AssignmentRecord[];
}): void {
  if (data.users) inMemoryUsers.splice(0, inMemoryUsers.length, ...data.users);
  if (data.clients) inMemoryClients.splice(0, inMemoryClients.length, ...data.clients);
  if (data.campaigns) inMemoryCampaigns.splice(0, inMemoryCampaigns.length, ...data.campaigns);
  if (data.tasks) inMemoryTasks.splice(0, inMemoryTasks.length, ...data.tasks);
  if (data.assignments) inMemoryAssignments.splice(0, inMemoryAssignments.length, ...data.assignments);
}

// Restores every in-memory store to the real app seed data (INITIAL_USERS etc.) — call in
// afterEach so one test's fixture data never leaks into the next.
export function __resetInMemoryDataForTesting(): void {
  __setInMemoryDataForTesting({
    users: [...INITIAL_USERS],
    clients: [...INITIAL_CLIENTS],
    campaigns: [...INITIAL_CAMPAIGNS],
    tasks: [...INITIAL_TASKS],
    assignments: [...INITIAL_ASSIGNMENTS],
  });
}

// Active authenticated session user for RLS evaluation
let currentSessionUser: UserRecord | null = (() => {
  try {
    const savedUserId = localStorage.getItem('agency_auth_user_id');
    if (savedUserId) {
      const found = INITIAL_USERS.find((u) => u.id === savedUserId);
      if (found) return found;
    }
  } catch {}
  return null;
})();

export function setSupabaseSessionUser(user: UserRecord | null): void {
  currentSessionUser = user;
}

export function getSupabaseSessionUser(): UserRecord | null {
  return currentSessionUser;
}

/**
 * RLS Authorization Policy for Employee/User Records:
 * 1. Executive Management (C-level): Can see ALL employees across the entire organization.
 * 2. Head of Technical: Can see ALL employees across the entire organization.
 * 3. Team Leaders: Can see ONLY employees of their own team (AM -> AM, MB -> MB, SEO -> SEO, Social -> Social).
 *    Cannot see Agents from other teams.
 * 4. Graphic Designers & Video Editors: Shared resources, visible to ALL roles where employee/team visibility is displayed.
 *    They do NOT automatically gain access to all employee records.
 * 5. Regular Employees & Sales (ai_engineer included — ordinary agent-level visibility, no special
 *    organization-wide reach): Visibility is strictly limited to their own role, team, and shared
 *    resources.
 */
export function isEmployeeAccessibleUnderRLS(
  viewer: UserRecord | { role: UserRole; id?: string } | null,
  targetEmployee: UserRecord
): boolean {
  // If no viewer is authenticated, only allow if explicitly authenticating or self-lookup
  if (!viewer) {
    return false;
  }

  // 1. Executive Management (C-level): complete organization-wide visibility
  if (viewer.role === 'executive') return true;

  // 2. Head of Technical: complete organization-wide visibility
  if (viewer.role === 'head_of_technical') return true;

  // User's own record is always accessible to themselves
  if (viewer.id && targetEmployee.id === viewer.id) return true;

  // 4. Shared resources: Graphic Designers and Video Editors are visible to ALL roles
  // (EXCEPT Sales who have no access to creative or technical operational staff)
  if (targetEmployee.role === 'graphic_designer' || targetEmployee.role === 'video_editor' || targetEmployee.role === 'ui_ux_designer') {
    return viewer.role !== 'sales';
  }

  // 4b. Shared-resource custom roles (e.g. a custom role in the Creative & Design department) are
  // visible to every non-sales caller, exactly like graphic_designer/video_editor above — mirrors
  // employee_visible()'s additive arm (20261101600000_custom_roles_employee_visibility.sql).
  // Placed here, before any built-in role's own early-return branch below, so it applies no
  // matter what the VIEWER's role is (built-in or custom) — this is purely a property of the
  // TARGET's role, same reasoning as the check immediately above.
  if (isSharedResourceCustomRole(targetEmployee.role)) {
    return viewer.role !== 'sales';
  }

  // 3. Team Leaders: see ONLY employees belonging to their own team (+ shared resources handled above)
  if (viewer.role === 'am_team_lead') {
    return targetEmployee.role === 'am_agent' || targetEmployee.role === 'am_team_lead';
  }

  if (viewer.role === 'media_buying_team_lead') {
    return targetEmployee.role === 'media_buying_agent' || targetEmployee.role === 'media_buying_team_lead';
  }

  if (viewer.role === 'seo_team_lead') {
    return (
      targetEmployee.role === 'seo_agent' ||
      targetEmployee.role === 'store_manager' ||
      targetEmployee.role === 'seo_content_agent' ||
      targetEmployee.role === 'seo_backlink_agent' ||
      targetEmployee.role === 'seo_team_lead'
    );
  }

  if (viewer.role === 'social_media_team_lead') {
    return targetEmployee.role === 'social_media_agent' || targetEmployee.role === 'social_media_team_lead';
  }

  // Graphic Designer and Video Editor do NOT gain access to all employee records
  if (viewer.role === 'graphic_designer' || viewer.role === 'video_editor' || viewer.role === 'ui_ux_designer') {
    return false;
  }

  // Sales employees: STRICT ISOLATION to Sales only
  if (viewer.role === 'sales') {
    return targetEmployee.role === 'sales';
  }

  // Regular Agents
  if (viewer.role === 'am_agent') {
    return targetEmployee.role === 'am_agent' || targetEmployee.role === 'am_team_lead';
  }

  if (viewer.role === 'media_buying_agent') {
    return targetEmployee.role === 'media_buying_agent' || targetEmployee.role === 'media_buying_team_lead';
  }

  if (
    viewer.role === 'seo_agent' ||
    viewer.role === 'store_manager' ||
    viewer.role === 'seo_content_agent' ||
    viewer.role === 'seo_backlink_agent'
  ) {
    return (
      targetEmployee.role === 'seo_agent' ||
      targetEmployee.role === 'store_manager' ||
      targetEmployee.role === 'seo_content_agent' ||
      targetEmployee.role === 'seo_backlink_agent' ||
      targetEmployee.role === 'seo_team_lead'
    );
  }

  if (viewer.role === 'social_media_agent') {
    return targetEmployee.role === 'social_media_agent' || targetEmployee.role === 'social_media_team_lead';
  }

  // Department peers for a custom-role VIEWER — only with employees.view_department_peers
  // granted (department default or per-role override), mirroring employee_visible()'s other
  // additive arm exactly. can() always returns false for a built-in viewer by construction, so
  // this can never change behavior for any of the 19 built-in roles — every built-in role either
  // already returned above via its own branch, or falls through to `return false` below exactly
  // as it did before this check existed.
  if (
    can(viewer, 'employees.view_department_peers') &&
    getActiveCustomRole(targetEmployee.role) &&
    getCustomRoleDepartmentId(viewer.role) === getCustomRoleDepartmentId(targetEmployee.role)
  ) {
    return true;
  }

  return false;
}

/**
 * Returns the exact list of allowed roles for a given viewer role
 */
export function getAllowedEmployeeRolesUnderRLS(viewerRole: UserRole): string[] {
  // Bug fix (2026-11-30, reported by Rahma): a ui_designer custom-role employee (Shimaa) was
  // missing from the Task Board's Employee filter dropdown for head_of_technical under "All
  // Teams" (the default team selection) — this function's executive/head_of_technical branch was
  // a pure pre-custom-roles-era hardcoded list of the 19 built-in UserRole literals, structurally
  // unable to include a custom role id like 'ui_designer'. employee_visible() (the real RLS) has
  // always granted executive/head_of_technical unconditional visibility of every employee
  // regardless of role, custom or built-in — this mirror just never caught up. The "Unmatched
  // (custom) role" fallback branch below this function already pulls custom role ids in via
  // getSharedResourceCustomRoleIds()/getCustomRoleDepartmentPeerIds() for every OTHER viewer role;
  // this was the one branch missed. Selecting a real department (e.g. "Creative & Design") was
  // already unaffected — that path goes through the assignable_employees() RPC instead, which was
  // never role-restricted.
  if (viewerRole === 'executive' || viewerRole === 'head_of_technical') {
    return [
      'executive',
      'head_of_technical',
      'sales',
      'am_team_lead',
      'am_agent',
      'media_buying_team_lead',
      'media_buying_agent',
      'seo_team_lead',
      'seo_agent',
      'store_manager',
      'seo_content_agent',
      'seo_backlink_agent',
      'programming_agent',
      'social_media_team_lead',
      'social_media_agent',
      'graphic_designer',
      'video_editor',
      'ui_ux_designer',
      'ai_engineer',
      'marketing_manager',
      'head_of_sales',
      ...getAllActiveCustomRoleIds(),
    ];
  }

  // Team leaders see: their team agents + themselves + Graphic Designers + Video Editors
  if (viewerRole === 'am_team_lead') {
    return ['am_team_lead', 'am_agent', 'graphic_designer', 'video_editor'];
  }
  if (viewerRole === 'media_buying_team_lead') {
    return ['media_buying_team_lead', 'media_buying_agent', 'graphic_designer', 'video_editor'];
  }
  if (viewerRole === 'seo_team_lead') {
    return ['seo_team_lead', 'seo_agent', 'store_manager', 'seo_content_agent', 'seo_backlink_agent', 'graphic_designer', 'video_editor'];
  }
  if (viewerRole === 'social_media_team_lead') {
    return ['social_media_team_lead', 'social_media_agent', 'graphic_designer', 'video_editor'];
  }

  // Graphic Designers & Video Editors
  if (viewerRole === 'ui_ux_designer') {
    return ['ui_ux_designer'];
  }
  if (viewerRole === 'graphic_designer' || viewerRole === 'video_editor') {
    return ['graphic_designer', 'video_editor'];
  }

  // Regular agents
  if (viewerRole === 'am_agent') {
    return ['am_agent', 'am_team_lead', 'graphic_designer', 'video_editor'];
  }
  if (viewerRole === 'media_buying_agent') {
    return ['media_buying_agent', 'media_buying_team_lead', 'graphic_designer', 'video_editor'];
  }
  if (
    viewerRole === 'seo_agent' ||
    viewerRole === 'store_manager' ||
    viewerRole === 'seo_content_agent' ||
    viewerRole === 'seo_backlink_agent'
  ) {
    return ['seo_agent', 'store_manager', 'seo_content_agent', 'seo_backlink_agent', 'seo_team_lead', 'graphic_designer', 'video_editor'];
  }
  if (viewerRole === 'social_media_agent') {
    return ['social_media_agent', 'social_media_team_lead', 'graphic_designer', 'video_editor'];
  }

  // Sales team isolation: ONLY sales
  if (viewerRole === 'sales') {
    return ['sales'];
  }

  // Unmatched (custom) role. This function is only ever used as a PRE-FILTER — the real
  // authorization decision for each row returned is isEmployeeAccessibleUnderRLS(), applied
  // afterward on the actual rows (see createUsersRLSQueryBuilder below) — so this list only needs
  // to be wide enough to never exclude a row that function would otherwise allow, mirroring
  // employee_visible()'s additive arms: self (the viewer's own role, previously missing here —
  // a custom-role employee could not even see their own row through this path before), the
  // shared creative pool, every shared-resource custom role, and (only if granted) this role's
  // own department peers.
  const sharedResourceCustomRoles = getSharedResourceCustomRoleIds();
  const peerRoles = can({ role: viewerRole }, 'employees.view_department_peers')
    ? getCustomRoleDepartmentPeerIds(viewerRole)
    : [];
  return [viewerRole, 'graphic_designer', 'video_editor', ...sharedResourceCustomRoles, ...peerRoles];
}

/**
 * RLS Authorization Policy for Clients:
 * - Sales: ONLY clients personally submitted (sales_owner_id === viewer.id)
 * - Executive and Head of Technical: ALL clients
 * - AM Team Lead: ALL clients in agency
 * - AM Agent: ONLY assigned clients (am_agent_id === viewer.id)
 * - Media Buying Team Lead: ALL clients
 * - Media Buying Agent: ONLY assigned clients
 */
export function isClientAccessibleUnderRLS(
  viewer: UserRecord | null,
  client: ClientRecord
): boolean {
  if (!viewer) return true;

  // 1. Sales Team: ONLY clients personally submitted
  if (viewer.role === 'sales') {
    return client.sales_owner_id === viewer.id;
  }

  // 2. Executive Management and Head of Technical: Full visibility
  if (viewer.role === 'executive' || viewer.role === 'head_of_technical') {
    return true;
  }

  // 3. AM Team Leader: All clients
  if (viewer.role === 'am_team_lead') {
    return true;
  }

  // 4. AM Agent: ONLY assigned clients
  if (viewer.role === 'am_agent') {
    return client.am_agent_id === viewer.id;
  }

  // 5. Media Buying Team Lead: Full visibility
  if (viewer.role === 'media_buying_team_lead') {
    return true;
  }

  // 6. Media Buying Agent: ONLY clients assigned to them
  if (viewer.role === 'media_buying_agent') {
    // Strict client-based exclusivity: formal assignment only, no ownership/task fallback
    return inMemoryAssignments.some(
      (a) => a.client_id === client.id && a.service_type === 'media_buying' && a.agent_id === viewer.id
    );
  }

  if (viewer.role === 'ui_ux_designer') {
    return inMemoryAssignments.some(
      (assignment) => assignment.client_id === client.id && assignment.service_type === 'interface' && assignment.agent_id === viewer.id
    );
  }

  // 7. SEO & Social Leads: Full visibility in their department
  if (viewer.role === 'seo_team_lead' || viewer.role === 'social_media_team_lead') {
    return true;
  }

  // 8. Other Agents: Assigned clients
  if (
    viewer.role === 'seo_agent' ||
    viewer.role === 'store_manager' ||
    viewer.role === 'seo_content_agent' ||
    viewer.role === 'seo_backlink_agent' ||
    viewer.role === 'social_media_agent'
  ) {
    return (
      inMemoryAssignments.some((a) => a.client_id === client.id && a.agent_id === viewer.id) ||
      inMemoryTasks.some((t) => t.client_id === client.id && t.assigned_to === viewer.id)
    );
  }

  return inMemoryTasks.some((t) => t.client_id === client.id && t.assigned_to === viewer.id);
}

/**
 * RLS Authorization Policy for Campaigns:
 * - Sales: Strictly FORBIDDEN (returns false)
 * - Executive: View-only all campaigns
 * - Head of Technical: View-only all campaigns
 * - AM Team Lead: View-only all client campaigns
 * - AM Agent: View-only campaigns of assigned clients
 * - Media Buying Team Lead: Full access to all campaigns
 * - Media Buying Agent: ONLY assigned campaigns
 */
export function isCampaignAccessibleUnderRLS(
  viewer: UserRecord | null,
  campaign: CampaignRecord
): boolean {
  if (!viewer) return true;

  // 1. Sales Team: Strictly NO access to campaigns
  if (viewer.role === 'sales') {
    return false;
  }

  // 2. Executive Management: View-only all campaigns
  if (viewer.role === 'executive') {
    return true;
  }

  // 3. Head of Technical: View-only all campaigns
  if (viewer.role === 'head_of_technical') {
    return true;
  }

  // 4. AM Team Leader: View-only all client campaigns
  if (viewer.role === 'am_team_lead') {
    return true;
  }

  // 5. AM Agent: View-only campaigns for assigned clients
  if (viewer.role === 'am_agent') {
    const client = inMemoryClients.find((c) => c.id === campaign.client_id);
    return client ? client.am_agent_id === viewer.id : false;
  }

  // 6. Media Buying Team Lead: Full visibility
  if (viewer.role === 'media_buying_team_lead') {
    return true;
  }

  // 7. Media Buying Agent: ONLY campaigns for clients formally assigned to them —
  //    ownership/creator no longer grants access on its own.
  if (viewer.role === 'media_buying_agent') {
    return inMemoryAssignments.some(
      (a) => a.client_id === campaign.client_id && a.service_type === 'media_buying' && a.agent_id === viewer.id
    );
  }

  return false;
}

/**
 * RLS Authorization Policy for Tasks — mirrors task_visible_v2() in
 * supabase/migrations/20261104000000_task_visibility_functions.sql (PR 2, task visibility
 * cutover). This demo/offline path has no in-memory equivalent of task_assignees, so "assignee"
 * here is still read off task.assigned_to — the single legacy column, which stays a 1:1 mirror of
 * task_assignees until a later PR ships real multi-assignee UI. That's consistent with current
 * reality, not a simplification that will drift from the real RLS:
 * - Sales: Strictly FORBIDDEN (returns false), no exceptions.
 * - Executive and Head of Technical (admin): All tasks.
 * - Creator (task.created_by === viewer.id): visible.
 * - Assignee (task.assigned_to === viewer.id): visible.
 * - The 4 built-in *_team_lead roles: visible if the task's creator OR assignee is on the
 *   caller's own team, PLUS a seo_team_lead carve-out also matching team 'Programming'
 *   (mirrors the existing seo_team_lead/programming_agent direct-report relationship).
 * - am_agent: visible on any task whose client is one they manage, independent of
 *   assignee/creator (AM oversight of the whole client, not just their own tasks on it).
 * - marketing_manager: visible if the task's creator OR assignee holds role graphic_designer
 *   or video_editor. No broader access.
 * - Subtasks (task.parent_task_id set): visible via EITHER the rules above applied to the
 *   subtask itself, OR by being able to see its parent task (recursing up to 2 more hops —
 *   task nesting is capped at 3 levels by a DB trigger, mirrored client-side by the `depth`
 *   guard below, so this always terminates).
 * A task with no assignee simply falls out of this with no special-casing: it's visible to its
 * creator, admins, and a team lead whose team matches the creator's team — never to an ordinary
 * agent who is neither (the am_agent/marketing_manager doors are independent of assignee status
 * by design, so they still apply the same way).
 */
export function isTaskAccessibleUnderRLS(
  viewer: UserRecord | null,
  task: TaskRecord,
  depth: number = 0
): boolean {
  if (!viewer) return true;

  // 1. Sales Team: Strictly NO access to internal tasks, no exceptions.
  if (viewer.role === 'sales') {
    return false;
  }

  // 2. Executive and Head of Technical: Full cross-team visibility.
  if (viewer.role === 'executive' || viewer.role === 'head_of_technical') {
    return true;
  }

  // 3. Creator.
  if (task.created_by === viewer.id) {
    return true;
  }

  // 4. Assignee.
  if (task.assigned_to === viewer.id) {
    return true;
  }

  // 5. Team leads: own team only (creator OR assignee on the caller's team), plus the
  // seo_team_lead/Programming carve-out mirroring employee_visible()/direct_report_visible().
  if (
    viewer.role === 'am_team_lead' ||
    viewer.role === 'media_buying_team_lead' ||
    viewer.role === 'seo_team_lead' ||
    viewer.role === 'social_media_team_lead'
  ) {
    const creator = inMemoryUsers.find((u) => u.id === task.created_by);
    const assignee = inMemoryUsers.find((u) => u.id === task.assigned_to);
    if (creator?.team === viewer.team || assignee?.team === viewer.team) {
      return true;
    }
    if (viewer.role === 'seo_team_lead' && (creator?.team === 'Programming' || assignee?.team === 'Programming')) {
      return true;
    }
  }

  // 6. am_agent: any task on a client they manage, independent of assignee/creator.
  if (viewer.role === 'am_agent' && task.client_id) {
    const client = inMemoryClients.find((c) => c.id === task.client_id);
    if (client && client.am_agent_id === viewer.id) {
      return true;
    }
  }

  // 7. marketing_manager: NOT a team lead of graphic_designer/video_editor — narrow,
  // cross-cutting visibility into ONLY those two roles' tasks (by creator OR assignee role, not
  // team, since they have different team values). No broader access.
  if (viewer.role === 'marketing_manager') {
    const creator = inMemoryUsers.find((u) => u.id === task.created_by);
    const assignee = inMemoryUsers.find((u) => u.id === task.assigned_to);
    const isCreative = (u: UserRecord | undefined) => u && (u.role === 'graphic_designer' || u.role === 'video_editor');
    if (isCreative(creator) || isCreative(assignee)) {
      return true;
    }
  }

  // 8. Subtask visibility inherited from an ancestor task (bounded by the
  // same 3-level nesting cap the DB trigger enforces).
  if (task.parent_task_id && depth < 3) {
    const parent = inMemoryTasks.find((t) => t.id === task.parent_task_id);
    if (parent) {
      return isTaskAccessibleUnderRLS(viewer, parent, depth + 1);
    }
  }

  return false;
}

/**
 * Builds the Storage object key for a task attachment upload:
 * "{task_id}/{attachment_id}-{sanitized filename}". The original filename is
 * never used as-is — this strips path separators, leading dots (blocks
 * traversal attempts and hidden-file tricks), and anything outside a safe
 * charset, then truncates length. storage.objects RLS relies on the task_id
 * being the first path segment (via storage.foldername()), and the
 * app-generated attachment_id prefix guarantees uniqueness independent of
 * whatever the uploader named the file.
 */
export function sanitizeAttachmentFilename(rawFilename: string): string {
  const base = rawFilename.split(/[/\\]/).pop() || 'file';
  const sanitized = base
    .replace(/^\.+/, '')
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .slice(0, 100);
  return sanitized || 'file';
}

export function buildAttachmentStoragePath(
  taskId: string,
  attachmentId: string,
  rawFilename: string
): string {
  return `${taskId}/${attachmentId}-${sanitizeAttachmentFilename(rawFilename)}`;
}

// Same convention as buildAttachmentStoragePath, for the 'meeting-recordings' bucket — keyed by
// client_id (not meeting_id) as the first path segment, since that's what the storage.objects
// RLS policies join against (see 20260914110000_meetings_write_and_recordings.sql).
export function buildMeetingRecordingStoragePath(
  clientId: string,
  meetingId: string,
  rawFilename: string
): string {
  return `${clientId}/${meetingId}-${sanitizeAttachmentFilename(rawFilename)}`;
}

// Same convention as buildMeetingRecordingStoragePath, for the 'client-contracts' bucket
// (Module 12 Phase 6).
export function buildClientContractStoragePath(
  clientId: string,
  contractId: string,
  rawFilename: string
): string {
  return `${clientId}/${contractId}-${sanitizeAttachmentFilename(rawFilename)}`;
}

// Same convention as buildClientContractStoragePath, for the 'client-renewal-payments' bucket
// (Client Renewals, 2026-11-18). kind distinguishes the two files a single payment can carry
// (transfer screenshot vs an optional new contract) so they never collide under the same
// paymentId prefix.
// Owner's 2026-12-23 request: every field this helper feeds (transfer screenshot, new contract)
// now accepts more than one file — index disambiguates multiple files uploaded in the same batch
// (e.g. two files picked at once with the same original filename) so they never collide under
// the same paymentId/kind prefix. Defaults to 0 so every pre-existing call site (always exactly
// one file) keeps producing the exact same path as before.
export function buildClientRenewalPaymentStoragePath(
  clientId: string,
  paymentId: string,
  kind: 'screenshot' | 'contract',
  rawFilename: string,
  index = 0
): string {
  const indexSegment = index > 0 ? `-${index}` : '';
  return `${clientId}/${paymentId}-${kind}${indexSegment}-${sanitizeAttachmentFilename(rawFilename)}`;
}

// Same convention, for the 'client-percentage-agreements' bucket (ClientRenewalsPage.tsx's
// "Percentage"/"نسبة" tab, 2026-12-16). First path segment MUST be the client's own id — the
// storage.objects RLS policies (20270260000000_client_percentage_agreements.sql) read
// (storage.foldername(name))[1] as the client_id to re-derive visibility from public.clients.
// Owner's 2026-12-23 request: this field now accepts more than one screenshot — index
// disambiguates multiple files uploaded in the same batch, same as
// buildClientRenewalPaymentStoragePath above. Defaults to 0 so every pre-existing call site keeps
// producing the exact same path as before.
export function buildClientPercentageAgreementStoragePath(
  clientId: string,
  agreementId: string,
  rawFilename: string,
  index = 0
): string {
  const indexSegment = index > 0 ? `-${index}` : '';
  return `${clientId}/${agreementId}-screenshot${indexSegment}-${sanitizeAttachmentFilename(rawFilename)}`;
}

// Same convention, for the 'brief-attachments' bucket. First path segment MUST be the brief's own
// id — the storage.objects RLS policies (20261130000000_brief_attachments.sql) read
// (storage.foldername(name))[1] as the brief_id to re-derive visibility from public.briefs.
export function buildBriefAttachmentStoragePath(
  briefId: string,
  attachmentId: string,
  rawFilename: string
): string {
  return `${briefId}/${attachmentId}-${sanitizeAttachmentFilename(rawFilename)}`;
}

// Same convention, for the 'client-access-attachments' bucket. First path segment MUST be the
// client's own id — the storage.objects RLS policies (20261201000000_client_access_attachments.sql)
// read (storage.foldername(name))[1] as the client_id directly (no join needed, unlike briefs).
export function buildClientAccessAttachmentStoragePath(
  clientId: string,
  attachmentId: string,
  rawFilename: string
): string {
  return `${clientId}/${attachmentId}-${sanitizeAttachmentFilename(rawFilename)}`;
}

// Same convention, for the 'daily-log-attachments' bucket. First path segment MUST be the daily
// log's own id — the storage.objects RLS policies (20261222100000_daily_log_attachments.sql) read
// (storage.foldername(name))[1] as the daily_log_id directly (no join needed, unlike briefs).
export function buildDailyLogAttachmentStoragePath(
  dailyLogId: string,
  attachmentId: string,
  rawFilename: string
): string {
  return `${dailyLogId}/${attachmentId}-${sanitizeAttachmentFilename(rawFilename)}`;
}

// Same convention, for the 'report-images' bucket (2026-12-04 — images a person inserts manually
// into a report's draft text, at an arbitrary point, not ones that arrive automatically via a
// linked task's own attachments). First path segment MUST be the report's own id — the
// storage.objects RLS policies (20270220000000_report_images.sql) read
// (storage.foldername(name))[1] as the report_id directly.
export function buildReportImageStoragePath(
  reportId: string,
  imageId: string,
  rawFilename: string
): string {
  return `${reportId}/${imageId}-${sanitizeAttachmentFilename(rawFilename)}`;
}

let rawClientInstance: SupabaseClient | null = null;

/**
 * New-format Supabase API keys (sb_publishable_..., sb_secret_...) are not JWTs.
 * When there is no active Supabase Auth session, @supabase/supabase-js (as of the
 * installed 2.115.0) falls back to sending the raw key itself as the
 * `Authorization: Bearer <key>` header on REST/database requests — the same fallback
 * was already fixed for realtime (2.88.0) and Edge Functions (2.110.4, via an internal
 * `omitApiKeyAsBearer` flag scoped only to that client), but not yet for the main
 * `.from()` REST client. PostgREST then tries to parse that non-JWT string as a JWT
 * and rejects the request with 401 — this is what breaks every unauthenticated (or
 * demo-login, which never creates a real Supabase Auth session) request against a
 * table that isn't wrapped by the RLS-emulation proxy below (packages, briefs,
 * assignments, daily_logs, extra_notes, etc.).
 *
 * Fix: wrap fetch and strip the Authorization header in exactly that one case — when
 * it's carrying the anon/publishable key back as its own bearer token — so the
 * request falls back to being authenticated by the `apikey` header alone, which is
 * the correct behavior for an anonymous/no-session request. A real signed-in
 * session's JWT is never equal to the raw key, so this never touches genuine
 * authenticated requests.
 */
function createSanitizedFetch(apiKey: string): typeof fetch {
  const selfBearer = `Bearer ${apiKey}`;
  return (input, init) => {
    const headers = new Headers(init?.headers);
    if (headers.get('Authorization') === selfBearer) {
      headers.delete('Authorization');
    }
    return fetch(input, { ...init, headers });
  };
}

function getRawSupabase(): SupabaseClient {
  if (!rawClientInstance) {
    const rawUrl = viteEnv.VITE_SUPABASE_URL as string | undefined;
    const rawKey = viteEnv.VITE_SUPABASE_ANON_KEY as string | undefined;

    const targetUrl = isSupabaseConfigured() ? sanitizeSupabaseUrl(rawUrl) : DEFAULT_URL;
    const targetKey = isSupabaseConfigured() ? sanitizeSupabaseKey(rawKey) : DEFAULT_KEY;

    const authOptions = {
      persistSession: true,
      autoRefreshToken: true,
    };

    try {
      rawClientInstance = createClient(targetUrl, targetKey, {
        auth: authOptions,
        global: {
          fetch: createSanitizedFetch(targetKey),
        },
      });
    } catch (err) {
      console.warn('Supabase initialization fallback:', err);
      rawClientInstance = createClient(DEFAULT_URL, DEFAULT_KEY, {
        auth: {
          persistSession: false,
          autoRefreshToken: false,
        },
        global: {
          fetch: createSanitizedFetch(DEFAULT_KEY),
        },
      });
    }
  }
  return rawClientInstance;
}

/**
 * Creates an RLS-enforced Query Builder for the 'users' table.
 * Direct queries from browser console, URL param manipulation, or UI state
 * cannot bypass this query layer.
 */
function createUsersRLSQueryBuilder(initialRawBuilder?: any) {
  // postgrest-js's PostgrestQueryBuilder.select()/insert()/update()/upsert()/delete()
  // each construct and return a NEW PostgrestFilterBuilder instance rather than
  // mutating themselves — the .eq()/.in()/etc. filter methods only exist on that
  // returned object, not on the original query builder. rawBuilder must be
  // reassigned on every call below, or every subsequent filter call throws
  // "rawBuilder.<method> is not a function".
  let rawBuilder: any = initialRawBuilder;
  let isSingle = false;
  let isMaybeSingle = false;
  let eqFilters: { column: string; value: any }[] = [];
  let inFilters: { column: string; values: any[] }[] = [];
  let orFilter: string | null = null;
  let updatePayload: any = null;

  const builder: any = {
    select: (_columns?: string) => {
      if (rawBuilder) rawBuilder = rawBuilder.select(_columns || '*');
      return builder;
    },
    eq: (column: string, value: any) => {
      eqFilters.push({ column, value });
      if (rawBuilder) rawBuilder = rawBuilder.eq(column, value);
      return builder;
    },
    neq: (column: string, value: any) => {
      if (rawBuilder) rawBuilder = rawBuilder.neq(column, value);
      return builder;
    },
    in: (column: string, values: any[]) => {
      inFilters.push({ column, values });
      if (rawBuilder) rawBuilder = rawBuilder.in(column, values);
      return builder;
    },
    or: (filter: string) => {
      orFilter = filter;
      if (rawBuilder) rawBuilder = rawBuilder.or(filter);
      return builder;
    },
    order: (column: string, options?: any) => {
      if (rawBuilder) rawBuilder = rawBuilder.order(column, options);
      return builder;
    },
    limit: (count: number) => {
      if (rawBuilder) rawBuilder = rawBuilder.limit(count);
      return builder;
    },
    single: () => {
      isSingle = true;
      if (rawBuilder) rawBuilder = rawBuilder.single();
      return builder;
    },
    maybeSingle: () => {
      isMaybeSingle = true;
      if (rawBuilder) rawBuilder = rawBuilder.maybeSingle();
      return builder;
    },
    update: (values: any) => {
      updatePayload = values;
      if (rawBuilder) rawBuilder = rawBuilder.update(values);
      return builder;
    },
    insert: (values: any) => {
      if (rawBuilder) rawBuilder = rawBuilder.insert(values);
      return builder;
    },
    delete: () => {
      if (rawBuilder) rawBuilder = rawBuilder.delete();
      return builder;
    },

    // Execution handler: Enforces Supabase Row Level Security
    then: async (onfulfilled?: (value: any) => any, onrejected?: (reason: any) => any) => {
      try {
        const viewer = getSupabaseSessionUser();

        // 1. Handle Update operations
        if (updatePayload) {
          const idFilter = eqFilters.find((f) => f.column === 'id');
          if (idFilter) {
            const target = inMemoryUsers.find((u) => u.id === idFilter.value);
            if (target) {
              Object.assign(target, updatePayload);
            }
          }
          const response = { data: updatePayload, error: null };
          return onfulfilled ? onfulfilled(response) : response;
        }

        // 2. Authentication lookup bypass (e.g. login finding user by auth_id or email)
        if (orFilter && (orFilter.includes('auth_id.eq.') || orFilter.includes('email.eq.'))) {
          // Parse or condition for login
          let matched: UserRecord | undefined;
          for (const user of inMemoryUsers) {
            if (orFilter.includes(user.email) || (user.auth_id && orFilter.includes(user.auth_id))) {
              matched = user;
              break;
            }
          }
          const response = isSingle || isMaybeSingle
            ? { data: matched || null, error: matched ? null : { message: 'User not found', code: 'PGRST116' } }
            : { data: matched ? [matched] : [], error: null };
          return onfulfilled ? onfulfilled(response) : response;
        }

        // 3. Direct ID lookup check (Prevent tampering via employee ID in URL or query)
        const idFilter = eqFilters.find((f) => f.column === 'id');
        if (idFilter) {
          const target = inMemoryUsers.find((u) => u.id === idFilter.value);
          if (!target) {
            const response = { data: null, error: { message: 'Employee record not found', code: 'PGRST116' } };
            return onfulfilled ? onfulfilled(response) : response;
          }

          // Check if viewer has RLS permission to view this specific employee
          const isAllowed = isEmployeeAccessibleUnderRLS(viewer, target);
          if (!isAllowed) {
            const response = {
              data: null,
              error: {
                message: `RLS Permission Denied: Row Level Security restricts access to employee record ${idFilter.value}.`,
                code: '42501',
              },
            };
            return onfulfilled ? onfulfilled(response) : response;
          }

          const response = isSingle || isMaybeSingle
            ? { data: target, error: null }
            : { data: [target], error: null };
          return onfulfilled ? onfulfilled(response) : response;
        }

        // 4. Session restoration check by auth_id
        const authIdFilter = eqFilters.find((f) => f.column === 'auth_id');
        if (authIdFilter) {
          const target = inMemoryUsers.find((u) => u.auth_id === authIdFilter.value);
          const response = isSingle || isMaybeSingle
            ? { data: target || null, error: target ? null : { message: 'User not found', code: 'PGRST116' } }
            : { data: target ? [target] : [], error: null };
          return onfulfilled ? onfulfilled(response) : response;
        }

        // 5. Query execution for Employee Lists / Cards / Matrix
        // If viewer is not authenticated yet, provide available users for login and demo accounts
        if (!viewer) {
          const response = { data: inMemoryUsers, error: null };
          return onfulfilled ? onfulfilled(response) : response;
        }

        // If live Supabase is configured, try querying live Supabase with role filter
        if (isSupabaseConfigured() && rawBuilder) {
          try {
            const allowedRoles = getAllowedEmployeeRolesUnderRLS(viewer.role);
            if (viewer.role !== 'executive' && viewer.role !== 'head_of_technical') {
              rawBuilder.in('role', allowedRoles);
            }
            const liveRes = await rawBuilder;
            if (!liveRes.error && liveRes.data && liveRes.data.length > 0) {
              // Extra client-side security pass on returned rows
              const verifiedData = liveRes.data.filter((u: UserRecord) => isEmployeeAccessibleUnderRLS(viewer, u));
              const response = { data: verifiedData, error: null };
              return onfulfilled ? onfulfilled(response) : response;
            }
          } catch (err) {
            console.warn('Live Supabase query failed, falling back to secure local store:', err);
          }
        }

        // Fallback or preview mode: Filter inMemoryUsers strictly according to RLS
        const allowedRoles = getAllowedEmployeeRolesUnderRLS(viewer.role);
        const authorizedUsers = inMemoryUsers.filter((u) => {
          return allowedRoles.includes(u.role) && isEmployeeAccessibleUnderRLS(viewer, u);
        });

        const response = { data: authorizedUsers, error: null };
        return onfulfilled ? onfulfilled(response) : response;
      } catch (err) {
        if (onrejected) return onrejected(err);
        throw err;
      }
    },
  };

  return builder;
}

/**
 * Creates an RLS-enforced Query Builder for the 'clients' table.
 */
function createClientsRLSQueryBuilder(initialRawBuilder?: any) {
  // See the comment in createUsersRLSQueryBuilder: rawBuilder must be
  // reassigned on every forwarded call, since postgrest-js returns a new
  // builder object from select()/insert()/update()/delete() rather than
  // mutating itself in place.
  let rawBuilder: any = initialRawBuilder;
  let isSingle = false;
  let isMaybeSingle = false;
  let eqFilters: { column: string; value: any }[] = [];
  let updatePayload: any = null;
  let insertPayload: any = null;

  const builder: any = {
    select: (_columns?: string) => {
      if (rawBuilder) rawBuilder = rawBuilder.select(_columns || '*');
      return builder;
    },
    eq: (column: string, value: any) => {
      eqFilters.push({ column, value });
      if (rawBuilder) rawBuilder = rawBuilder.eq(column, value);
      return builder;
    },
    neq: (column: string, value: any) => {
      if (rawBuilder) rawBuilder = rawBuilder.neq(column, value);
      return builder;
    },
    in: (column: string, values: any[]) => {
      if (rawBuilder) rawBuilder = rawBuilder.in(column, values);
      return builder;
    },
    order: (column: string, options?: any) => {
      if (rawBuilder) rawBuilder = rawBuilder.order(column, options);
      return builder;
    },
    limit: (count: number) => {
      if (rawBuilder) rawBuilder = rawBuilder.limit(count);
      return builder;
    },
    single: () => {
      isSingle = true;
      if (rawBuilder) rawBuilder = rawBuilder.single();
      return builder;
    },
    maybeSingle: () => {
      isMaybeSingle = true;
      if (rawBuilder) rawBuilder = rawBuilder.maybeSingle();
      return builder;
    },
    update: (values: any) => {
      updatePayload = values;
      if (rawBuilder) rawBuilder = rawBuilder.update(values);
      return builder;
    },
    insert: (values: any) => {
      insertPayload = values;
      if (rawBuilder) rawBuilder = rawBuilder.insert(values);
      return builder;
    },
    delete: () => {
      if (rawBuilder) rawBuilder = rawBuilder.delete();
      return builder;
    },
    then: async (onfulfilled?: (value: any) => any, onrejected?: (reason: any) => any) => {
      try {
        const viewer = getSupabaseSessionUser();

        // 1. Handle Insert
        if (insertPayload) {
          const toAdd = Array.isArray(insertPayload) ? insertPayload : [insertPayload];
          for (const item of toAdd) {
            inMemoryClients.unshift(item);
          }
          const response = { data: insertPayload, error: null };
          return onfulfilled ? onfulfilled(response) : response;
        }

        // 2. Handle Update
        if (updatePayload) {
          const idFilter = eqFilters.find((f) => f.column === 'id');
          if (idFilter) {
            const target = inMemoryClients.find((c) => c.id === idFilter.value);
            if (target) {
              Object.assign(target, updatePayload);
            }
          }
          const response = { data: updatePayload, error: null };
          return onfulfilled ? onfulfilled(response) : response;
        }

        // 3. Handle Select
        let results = inMemoryClients.filter((c) => isClientAccessibleUnderRLS(viewer, c));

        for (const eq of eqFilters) {
          results = results.filter((item: any) => item[eq.column] === eq.value);
        }

        const response = isSingle || isMaybeSingle
          ? { data: results[0] || null, error: results[0] ? null : (isSingle ? { message: 'Not found', code: 'PGRST116' } : null) }
          : { data: results, error: null };

        return onfulfilled ? onfulfilled(response) : response;
      } catch (err) {
        if (onrejected) return onrejected(err);
        throw err;
      }
    },
  };
  return builder;
}

/**
 * Creates an RLS-enforced Query Builder for the 'campaigns' table.
 */
function createCampaignsRLSQueryBuilder(initialRawBuilder?: any) {
  // See the comment in createUsersRLSQueryBuilder: rawBuilder must be
  // reassigned on every forwarded call, since postgrest-js returns a new
  // builder object from select()/insert()/update()/delete() rather than
  // mutating itself in place.
  let rawBuilder: any = initialRawBuilder;
  let isSingle = false;
  let isMaybeSingle = false;
  let eqFilters: { column: string; value: any }[] = [];
  let updatePayload: any = null;
  let insertPayload: any = null;

  const builder: any = {
    select: (_columns?: string) => {
      if (rawBuilder) rawBuilder = rawBuilder.select(_columns || '*');
      return builder;
    },
    eq: (column: string, value: any) => {
      eqFilters.push({ column, value });
      if (rawBuilder) rawBuilder = rawBuilder.eq(column, value);
      return builder;
    },
    neq: (column: string, value: any) => {
      if (rawBuilder) rawBuilder = rawBuilder.neq(column, value);
      return builder;
    },
    in: (column: string, values: any[]) => {
      if (rawBuilder) rawBuilder = rawBuilder.in(column, values);
      return builder;
    },
    order: (column: string, options?: any) => {
      if (rawBuilder) rawBuilder = rawBuilder.order(column, options);
      return builder;
    },
    limit: (count: number) => {
      if (rawBuilder) rawBuilder = rawBuilder.limit(count);
      return builder;
    },
    single: () => {
      isSingle = true;
      if (rawBuilder) rawBuilder = rawBuilder.single();
      return builder;
    },
    maybeSingle: () => {
      isMaybeSingle = true;
      if (rawBuilder) rawBuilder = rawBuilder.maybeSingle();
      return builder;
    },
    update: (values: any) => {
      updatePayload = values;
      if (rawBuilder) rawBuilder = rawBuilder.update(values);
      return builder;
    },
    insert: (values: any) => {
      insertPayload = values;
      if (rawBuilder) rawBuilder = rawBuilder.insert(values);
      return builder;
    },
    delete: () => {
      if (rawBuilder) rawBuilder = rawBuilder.delete();
      return builder;
    },
    then: async (onfulfilled?: (value: any) => any, onrejected?: (reason: any) => any) => {
      try {
        const viewer = getSupabaseSessionUser();

        // 1. Handle Insert: check role permission
        if (insertPayload) {
          if (viewer) {
            const rMeta = getRoleInfo(viewer.role);
            if (!rMeta.canCreateCampaign) {
              const errResp = {
                data: null,
                error: {
                  message: `RLS Permission Denied: Role '${viewer.role}' does not have permission to create campaigns.`,
                  code: '42501',
                },
              };
              return onfulfilled ? onfulfilled(errResp) : errResp;
            }
          }
          const toAdd = Array.isArray(insertPayload) ? insertPayload : [insertPayload];
          for (const item of toAdd) {
            inMemoryCampaigns.unshift(item);
          }
          const response = { data: insertPayload, error: null };
          return onfulfilled ? onfulfilled(response) : response;
        }

        // 2. Handle Update: only allowed edit roles
        if (updatePayload) {
          const idFilter = eqFilters.find((f) => f.column === 'id');
          if (idFilter) {
            const target = inMemoryCampaigns.find((c) => c.id === idFilter.value);
            if (target) {
              // Check edit permission — client assignment, not campaign ownership/creator
              const canEdit = viewer?.role === 'media_buying_team_lead' ||
                (viewer?.role === 'media_buying_agent' &&
                  inMemoryAssignments.some(
                    (a) =>
                      a.client_id === target.client_id &&
                      a.service_type === 'media_buying' &&
                      a.agent_id === viewer.id
                  )) ||
                (viewer?.role === 'am_agent' &&
                  inMemoryClients.find((c) => c.id === target.client_id)?.am_agent_id === viewer.id);
              if (!canEdit) {
                const errResp = {
                  data: null,
                  error: {
                    message: `RLS Permission Denied: Role '${viewer?.role}' is view-only and cannot edit campaigns.`,
                    code: '42501',
                  },
                };
                return onfulfilled ? onfulfilled(errResp) : errResp;
              }
              Object.assign(target, updatePayload);
            }
          }
          const response = { data: updatePayload, error: null };
          return onfulfilled ? onfulfilled(response) : response;
        }

        // 3. Handle Select: filter with isCampaignAccessibleUnderRLS
        let results = inMemoryCampaigns.filter((c) => isCampaignAccessibleUnderRLS(viewer, c));

        for (const eq of eqFilters) {
          results = results.filter((item: any) => item[eq.column] === eq.value);
        }

        const response = isSingle || isMaybeSingle
          ? { data: results[0] || null, error: results[0] ? null : (isSingle ? { message: 'Campaign not found', code: 'PGRST116' } : null) }
          : { data: results, error: null };

        return onfulfilled ? onfulfilled(response) : response;
      } catch (err) {
        if (onrejected) return onrejected(err);
        throw err;
      }
    },
  };
  return builder;
}

/**
 * Creates an RLS-enforced Query Builder for the 'tasks' table.
 */
function createTasksRLSQueryBuilder(initialRawBuilder?: any) {
  // See the comment in createUsersRLSQueryBuilder: rawBuilder must be
  // reassigned on every forwarded call, since postgrest-js returns a new
  // builder object from select()/insert()/update()/delete() rather than
  // mutating itself in place.
  let rawBuilder: any = initialRawBuilder;
  let isSingle = false;
  let isMaybeSingle = false;
  let eqFilters: { column: string; value: any }[] = [];
  let updatePayload: any = null;
  let insertPayload: any = null;

  const builder: any = {
    select: (_columns?: string) => {
      if (rawBuilder) rawBuilder = rawBuilder.select(_columns || '*');
      return builder;
    },
    eq: (column: string, value: any) => {
      eqFilters.push({ column, value });
      if (rawBuilder) rawBuilder = rawBuilder.eq(column, value);
      return builder;
    },
    neq: (column: string, value: any) => {
      if (rawBuilder) rawBuilder = rawBuilder.neq(column, value);
      return builder;
    },
    in: (column: string, values: any[]) => {
      if (rawBuilder) rawBuilder = rawBuilder.in(column, values);
      return builder;
    },
    order: (column: string, options?: any) => {
      if (rawBuilder) rawBuilder = rawBuilder.order(column, options);
      return builder;
    },
    limit: (count: number) => {
      if (rawBuilder) rawBuilder = rawBuilder.limit(count);
      return builder;
    },
    single: () => {
      isSingle = true;
      if (rawBuilder) rawBuilder = rawBuilder.single();
      return builder;
    },
    maybeSingle: () => {
      isMaybeSingle = true;
      if (rawBuilder) rawBuilder = rawBuilder.maybeSingle();
      return builder;
    },
    update: (values: any) => {
      updatePayload = values;
      if (rawBuilder) rawBuilder = rawBuilder.update(values);
      return builder;
    },
    insert: (values: any) => {
      insertPayload = values;
      if (rawBuilder) rawBuilder = rawBuilder.insert(values);
      return builder;
    },
    delete: () => {
      if (rawBuilder) rawBuilder = rawBuilder.delete();
      return builder;
    },
    then: async (onfulfilled?: (value: any) => any, onrejected?: (reason: any) => any) => {
      try {
        const viewer = getSupabaseSessionUser();

        // 1. Handle Insert
        if (insertPayload) {
          const toAdd = Array.isArray(insertPayload) ? insertPayload : [insertPayload];
          for (const item of toAdd) {
            inMemoryTasks.unshift(item);
          }
          const response = { data: insertPayload, error: null };
          return onfulfilled ? onfulfilled(response) : response;
        }

        // 2. Handle Update
        if (updatePayload) {
          const idFilter = eqFilters.find((f) => f.column === 'id');
          if (idFilter) {
            const target = inMemoryTasks.find((t) => t.id === idFilter.value);
            if (target) {
              Object.assign(target, updatePayload);
            }
          }
          const response = { data: updatePayload, error: null };
          return onfulfilled ? onfulfilled(response) : response;
        }

        // 3. Handle Select
        let results = inMemoryTasks.filter((t) => isTaskAccessibleUnderRLS(viewer, t));

        for (const eq of eqFilters) {
          results = results.filter((item: any) => item[eq.column] === eq.value);
        }

        const response = isSingle || isMaybeSingle
          ? { data: results[0] || null, error: results[0] ? null : (isSingle ? { message: 'Task not found', code: 'PGRST116' } : null) }
          : { data: results, error: null };

        return onfulfilled ? onfulfilled(response) : response;
      } catch (err) {
        if (onrejected) return onrejected(err);
        throw err;
      }
    },
  };
  return builder;
}

// Proxied Supabase Client that intercepts queries to 'users', 'clients', 'campaigns', and 'tasks' to enforce RLS
export const getSupabase = (): SupabaseClient => {
  const raw = getRawSupabase();

  const proxyClient = new Proxy(raw, {
    get(target, prop, receiver) {
      if (prop === 'from') {
        return (tableName: string) => {
          const rawBuilder = (target as any).from(tableName);
          if (tableName === 'users') {
            return createUsersRLSQueryBuilder(rawBuilder);
          }
          if (tableName === 'clients') {
            return createClientsRLSQueryBuilder(rawBuilder);
          }
          if (tableName === 'campaigns') {
            return createCampaignsRLSQueryBuilder(rawBuilder);
          }
          if (tableName === 'tasks') {
            return createTasksRLSQueryBuilder(rawBuilder);
          }
          return rawBuilder;
        };
      }
      return Reflect.get(target, prop, receiver);
    },
  });

  return proxyClient as unknown as SupabaseClient;
};

export const supabase = getSupabase();

// Unwrapped client, bypassing the legacy client-side RLS-emulation proxy above (users/clients/
// campaigns/tasks) for callers that aren't an employee session — that proxy is built entirely
// around getSupabaseSessionUser() returning an employee-shaped UserRecord (via
// setSupabaseSessionUser, called only from App.tsx's employee auth flow) and was superseded as
// the actual security boundary by real Postgres RLS several migrations ago (see
// 20260906120000_rls_policies.sql's header). The Client Portal (ClientPortalApp.tsx) never calls
// setSupabaseSessionUser, so its `clients` table read goes through this instead, relying purely
// on Postgres RLS (clients_select_portal_rls) the same way every unwrapped table already does.
export const supabaseRaw: SupabaseClient = getRawSupabase();

// Supabase/PostgREST silently caps any single `.select()` at a server-side default row limit
// (1000 rows on this project — nothing in supabase/config.toml overrides it) with NO error and NO
// indication in the response that rows were left out. A plain `.from(table).select('*')` with no
// `.range()` therefore looks identical whether the table has 10 rows or 10,000 — until the table
// crosses that 1000-row line, at which point whichever rows fall outside the returned page just
// silently vanish from every screen that depends on that fetch. This is exactly what happened to
// `tasks` (1038 rows) and `task_assignees` (1392 rows) once the agency's real usage history grew
// past it: newer rows (new tasks, newly-added assignees) were the ones most likely to land past
// row 1000 and disappear, while anyone staring at the code saw nothing wrong — the request
// "succeeded" and returned data, just not all of it.
//
// Fix: page through until a page comes back shorter than the page size, which is the only way to
// know you've reached the real end of the table (a short/empty page) rather than an arbitrary
// server-side cutoff. Ordering by orderColumns makes the row ordering deterministic across pages —
// without it, Postgres offers no guarantee that two separate page requests against an un-ordered
// query see the same row order, which could silently skip or duplicate rows exactly like the bug
// this is fixing.
//
// orderColumns defaults to ['id'], which fits most tables in this project (tasks, users, clients,
// ...), but NOT every table has a single `id` primary key — task_assignees and task_platform_links,
// for instance, use a composite primary key (task_id, user_id) / (task_id, platform_id) with no
// `id` column at all, so ordering by 'id' there throws ("column ... does not exist"), not silently
// — always pass the table's real primary-key column(s) explicitly when it isn't a plain `id`.
//
// Use this (not a bare `.select()`) for any fetch that is meant to load an ENTIRE table's rows into
// app state with no filter narrowing it to a bounded set. A `.select()` already narrowed with
// `.eq()/.in()` to a known-small, bounded set (a single task's comments, one client's campaigns,
// etc.) doesn't need this.
// Shared pagination loop. Every fetch* helper below hit the exact same silent-1000-row-cap problem
// and, until this consolidation, each re-implemented its own copy of this loop (confirmed via a
// full-codebase duplication audit: fetchAllRows/fetchRowsSince/fetchRowsInRange/fetchTasksWindowed/
// fetchClosedTasksInRange were byte-identical in this part, differing only in which filters they
// applied before paginating). Consolidated here so the pagination logic itself — page size, the
// "short page means done" termination check, error short-circuiting — exists exactly once.
//
// 2026-12-15 — switched from OFFSET pagination (`.range(from, from+999)`) to keyset/"seek"
// pagination. Supabase's Query Performance report showed task_assignees/task_platform_links (both
// fetched through fetchAllRows) averaging several SECONDS per page, worst case near Postgres's own
// statement ceiling. The reason: OFFSET pagination asks Postgres for "skip N rows, then give me the
// next 1000" — to honor that, Postgres (and every row's RLS check) has to walk through all N
// skipped rows on EVERY page, not just the page actually returned. Page 1 re-walks nothing, but
// page 5 re-walks 4000 rows just to throw them away, page 10 re-walks 9000, and so on — the cost
// grows with the table, independent of how many rows are actually wanted. Keyset pagination instead
// remembers the last row of the previous page (its orderColumns values) and asks for "everything
// that sorts after THIS specific row" — Postgres can jump straight there using the same index that
// already backs the .order() call, so every page costs about the same regardless of how deep into
// the table it is.
//
// buildPage is called once per page and must return a *fresh* query each time, with every filter
// and .order() call already applied, plus the keyset condition for `cursor` when it isn't null
// (this function only ever adds .limit()) — Supabase/PostgREST query builders are not safely
// reusable across calls once a terminal method has been awaited on them, so each page needs its own
// freshly-built query object. `cursor` is null for the first page and, after that, the previous
// page's last row's orderColumns values in order (see applyKeysetCursor below for how a caller
// should turn that into a filter).
//
// Behavior preserved exactly from every pre-consolidation caller in every other respect: requests
// PAGE_SIZE (1000) rows at a time, stops the moment a page comes back shorter than PAGE_SIZE
// (including an empty final/only page), and returns immediately with { data: null, error } on the
// first page that errors (no partial results returned alongside an error, matching prior behavior).
const PAGE_SIZE = 1000;

// Builds the keyset ("seek") condition for the page after `cursor` (the previous page's last row's
// orderColumns values, in order). For ascending orderColumns [c0, c1, ..., cn] and cursor values
// [v0, v1, ..., vn], "everything that sorts strictly after this row" is:
//   c0 > v0
//   OR (c0 = v0 AND c1 > v1)
//   OR (c0 = v0 AND c1 = v1 AND c2 > v2)
//   ... and so on for however many columns the table's order needs (composite primary keys with no
// single `id`, like task_assignees' (task_id, user_id), need every column; the common single-column
// case reduces to a plain `.gt(col, value)`, no `.or()` needed at all.
function applyKeysetCursor<
  Q extends { gt: (col: string, val: unknown) => Q; or: (filter: string) => Q }
>(query: Q, orderColumns: string[], cursor: unknown[]): Q {
  if (orderColumns.length === 1) {
    return query.gt(orderColumns[0], cursor[0]);
  }
  const clauses = orderColumns.map((col, i) => {
    const gtPart = `${col}.gt.${cursor[i]}`;
    if (i === 0) return gtPart;
    const eqPrefix = orderColumns.slice(0, i).map((eqCol, j) => `${eqCol}.eq.${cursor[j]}`);
    return `and(${eqPrefix.join(',')},${gtPart})`;
  });
  return query.or(clauses.join(','));
}

async function fetchPaginatedRows<T>(
  buildPage: (
    cursor: unknown[] | null
  ) => { limit: (n: number) => PromiseLike<{ data: unknown; error: { message?: string } | null }> },
  orderColumns: string[] = ['id']
): Promise<{ data: T[] | null; error: { message?: string } | null }> {
  const allRows: T[] = [];
  let cursor: unknown[] | null = null;

  // eslint-disable-next-line no-constant-condition
  while (true) {
    const { data, error } = await buildPage(cursor).limit(PAGE_SIZE);

    if (error) return { data: null, error };

    const rows = (data as T[] | null) || [];
    allRows.push(...rows);

    if (rows.length < PAGE_SIZE) break;
    const lastRow = rows[rows.length - 1] as unknown as Record<string, unknown>;
    cursor = orderColumns.map((col) => lastRow[col]);
  }

  return { data: allRows, error: null };
}

export async function fetchAllRows<T>(
  client: SupabaseClient,
  table: string,
  select: string = '*',
  orderColumns: string[] = ['id']
): Promise<{ data: T[] | null; error: { message?: string } | null }> {
  return fetchPaginatedRows<T>((cursor) => {
    let query = client.from(table).select(select);
    for (const col of orderColumns) {
      query = query.order(col, { ascending: true });
    }
    if (cursor) query = applyKeysetCursor(query, orderColumns, cursor);
    return query;
  }, orderColumns);
}

// Same silent-1000-row-cap problem fetchAllRows solves, but for the opposite case: a handful of
// date-stamped activity tables (daily_logs, capacity_logs, extra_notes) that are fetched in full
// on every app load/refresh even though most screens that read them only ever look at recent
// data. That's not a correctness bug like fetchAllRows's — a bare `.select('*')` on these still
// returns every row, no silent truncation — but is a standing drag on Supabase's Egress/Log
// Ingestion usage that grows every day as these tables grow, independent of how much of that
// history anyone is actually looking at right now.
//
// fetchRowsSince narrows the initial load to rows on/after `sinceIso` (an inclusive 'YYYY-MM-DD'
// cutoff, matching these tables' own `date` column format) while still paging past the 1000-row
// cap within that window, so a page is never silently dropped if the window itself is large. Any
// screen that genuinely needs an older row (a custom report period, "all dates") fetches that
// specific gap on demand instead — see ensureDailyLogsSince/ensureAllDailyLogsLoaded and their
// extra_notes equivalents in App.tsx — rather than this helper ever being asked to load more than
// one bounded window at a time.
export async function fetchRowsSince<T>(
  client: SupabaseClient,
  table: string,
  dateColumn: string,
  sinceIso: string,
  select: string = '*',
  orderColumns: string[] = ['id']
): Promise<{ data: T[] | null; error: { message?: string } | null }> {
  return fetchPaginatedRows<T>((cursor) => {
    let query = client.from(table).select(select).gte(dateColumn, sinceIso);
    for (const col of orderColumns) {
      query = query.order(col, { ascending: true });
    }
    if (cursor) query = applyKeysetCursor(query, orderColumns, cursor);
    return query;
  }, orderColumns);
}

// The on-demand counterpart to fetchRowsSince above: a narrow backfill for exactly the gap a
// screen needs (a custom report period's start/end), not another full-table or full-window fetch.
// Both bounds are inclusive, matching the 'YYYY-MM-DD' string comparison these date columns
// already support. Kept separate from fetchRowsSince (rather than an optional `toIso` on it) so
// the common "just give me recent rows" call site stays a 2-bound-free call.
export async function fetchRowsInRange<T>(
  client: SupabaseClient,
  table: string,
  dateColumn: string,
  fromIso: string,
  toIso: string,
  select: string = '*',
  orderColumns: string[] = ['id']
): Promise<{ data: T[] | null; error: { message?: string } | null }> {
  return fetchPaginatedRows<T>((cursor) => {
    let query = client.from(table).select(select).gte(dateColumn, fromIso).lte(dateColumn, toIso);
    for (const col of orderColumns) {
      query = query.order(col, { ascending: true });
    }
    if (cursor) query = applyKeysetCursor(query, orderColumns, cursor);
    return query;
  }, orderColumns);
}

// tasks-specific initial load: closed tasks whose completed_at falls on/after closedSinceIso
// (same reasoning as fetchRowsSince above, narrowed to just that one status), PLUS open tasks
// (any status other than 'closed').
//
// 2026-12-15 (CPU-load mitigation ahead of a known high-traffic window): open tasks used to have
// NO date bound at all — "every open task, company-wide, regardless of age" — which was fine when
// the company was small but, unlike 'closed' (which only grows because nothing ever leaves it),
// was always going to keep growing right alongside headcount/usage, with task_visible_v2 evaluated
// once per candidate row even for a role that ends up seeing none of them (same cost shape as the
// 2026-12-14 role-gating work, see shouldLoadTasksModule in App.tsx). openSinceIso/assignedTaskIds
// below narrow that the same way closedSinceIso already narrows 'closed':
//   - open tasks are only included by default if due_date is on/after openSinceIso (an old OPEN
//     task is usually the most important one to see — overdue — unlike an old closed one, so this
//     is NOT safe to apply unconditionally the way the closed window is), OR
//   - the task's id is in assignedTaskIds (every task this specific caller is assigned to via
//     task_assignees, regardless of age) — so nobody ever loses visibility of their own work.
// Both params are optional and default to the old unbounded behavior when omitted/null, so any
// other caller of this function that hasn't been updated keeps working exactly as before.
// Tasks outside both of these are never deleted or hidden from the database — only from this
// default fetch — and remain reachable via fetchOpenTasksInRange below (CrossTeamTaskBoard's
// "load older tasks" control), the open-task mirror of fetchClosedTasksInRange.
export async function fetchTasksWindowed<T>(
  client: SupabaseClient,
  closedSinceIso: string,
  openSinceIso?: string | null,
  assignedTaskIds?: string[] | null,
  select: string = '*',
  orderColumns: string[] = ['id']
): Promise<{ data: T[] | null; error: { message?: string } | null }> {
  return fetchPaginatedRows<T>((cursor) => {
    let query = client.from('tasks').select(select);
    if (openSinceIso) {
      const assignedIdsClause =
        assignedTaskIds && assignedTaskIds.length > 0 ? `,id.in.(${assignedTaskIds.join(',')})` : '';
      query = query.or(
        `and(status.eq.closed,completed_at.gte.${closedSinceIso}),` +
          `and(status.neq.closed,or(due_date.gte.${openSinceIso}${assignedIdsClause}))`
      );
    } else {
      // Legacy/unwindowed-open-tasks shape, preserved for any caller not yet passing openSinceIso.
      query = query.or(`status.neq.closed,completed_at.gte.${closedSinceIso}`);
    }
    for (const col of orderColumns) {
      query = query.order(col, { ascending: true });
    }
    if (cursor) query = applyKeysetCursor(query, orderColumns, cursor);
    return query;
  }, orderColumns);
}

// On-demand backfill for OPEN tasks only — the open-task mirror of fetchClosedTasksInRange below.
// Fetches every open task whose due_date is on/after fromIso (no upper bound: unlike the closed
// backfill, there's no "future" to exclude for an open task), for CrossTeamTaskBoard's "load older
// tasks" control, so an old open task outside the default window is always one click away rather
// than truly gone from the UI.
export async function fetchOpenTasksInRange<T>(
  client: SupabaseClient,
  fromIso: string,
  select: string = '*',
  orderColumns: string[] = ['id']
): Promise<{ data: T[] | null; error: { message?: string } | null }> {
  return fetchPaginatedRows<T>((cursor) => {
    let query = client.from('tasks').select(select).neq('status', 'closed').gte('due_date', fromIso);
    for (const col of orderColumns) {
      query = query.order(col, { ascending: true });
    }
    if (cursor) query = applyKeysetCursor(query, orderColumns, cursor);
    return query;
  }, orderColumns);
}

// On-demand backfill for fetchTasksWindowed above: closed tasks whose completed_at falls within
// an explicit [fromIso, toIso] range the user picked (CrossTeamTaskBoard's Closed-column date
// range control) -- not another full-table fetch. Both bounds inclusive, 'YYYY-MM-DD'.
export async function fetchClosedTasksInRange<T>(
  client: SupabaseClient,
  fromIso: string,
  toIso: string,
  select: string = '*',
  orderColumns: string[] = ['id']
): Promise<{ data: T[] | null; error: { message?: string } | null }> {
  return fetchPaginatedRows<T>((cursor) => {
    let query = client
      .from('tasks')
      .select(select)
      .eq('status', 'closed')
      .gte('completed_at', fromIso)
      .lte('completed_at', toIso);
    for (const col of orderColumns) {
      query = query.order(col, { ascending: true });
    }
    if (cursor) query = applyKeysetCursor(query, orderColumns, cursor);
    return query;
  }, orderColumns);
}

// KMS Executive Assistant (2026-12-28, Phase 1 — see areas/kms-executive-assistant.md): a
// dedicated, on-demand, org-wide overdue-tasks count/breakdown for the new Executive Assistant
// screen. Deliberately NOT derived from the in-memory `tasks` state App.tsx's loadData() already
// holds — that array is windowed (OPEN_TASKS_DEFAULT_WINDOW_DAYS, see fetchTasksWindowed above),
// so an old overdue task assigned to someone other than the viewer would be silently missing from
// it and this screen would under-report "overdue tasks" to management. This query instead runs
// only when the Executive Assistant screen is actually opened (not on every login), and selects
// only `team` (no other columns) to keep the payload tiny regardless of how many overdue tasks
// exist — same per-row RLS evaluation cost as any other tasks query, but no login-time cost added.
export async function fetchOverdueOpenTaskTeams(
  client: SupabaseClient,
  todayIso: string
): Promise<{ data: { team: string | null }[] | null; error: { message?: string } | null }> {
  return fetchPaginatedRows<{ team: string | null }>((cursor) => {
    let query = client
      .from('tasks')
      .select('id, team')
      .lt('due_date', todayIso)
      .not('status', 'in', '(completed,closed)');
    query = query.order('id', { ascending: true });
    if (cursor) query = applyKeysetCursor(query, ['id'], cursor);
    return query;
  }, ['id']);
}

// Board-wide date range (2026-12-15, owner-requested unification of the two on-demand backfills
// above into one control): fetches EVERY status at once for an explicit [fromIso, toIso] the user
// picks on the Task Board — not scoped to one column/status the way fetchClosedTasksInRange/
// fetchOpenTasksInRange above are individually. Closed/completed tasks are matched by
// completed_at (when the work was actually finished). Every other status (todo/in_progress/edit/
// blocked) is matched by created_at, NOT due_date (owner-flagged 2026-12-15): the task-creation
// form (CrossTeamTaskBoard's newDueDate state) pre-fills due_date to "today + 3 days" as a raw
// placeholder, which many employees leave untouched — so due_date is often not a deliberately-set,
// meaningful deadline at all, and filtering by it would silently exclude/include rows based on a
// default nobody chose. created_at is a `not null default now()` DB column (canonical_schema_v2),
// set once at insert time and never editable afterward, so it reliably reflects "when this task
// actually entered the system" regardless of what the due_date field happens to hold. A literal
// filter, by design: a still-open task created outside [fromIso, toIso] — including one created
// before fromIso that is still being worked on — is excluded, same as any other row outside the
// range (owner-confirmed: this is a review/report-style filter, not a "never hide active work"
// guarantee; loadData()'s own default window already keeps every task assigned to the current
// employee loaded regardless of date, independent of this control — see fetchTasksWindowed's
// assignedTaskIds).
export async function fetchTasksInDateRange<T>(
  client: SupabaseClient,
  fromIso: string,
  toIso: string,
  select: string = '*',
  orderColumns: string[] = ['id']
): Promise<{ data: T[] | null; error: { message?: string } | null }> {
  return fetchPaginatedRows<T>((cursor) => {
    let query = client
      .from('tasks')
      .select(select)
      .or(
        `and(status.in.(closed,completed),completed_at.gte.${fromIso},completed_at.lte.${toIso}),` +
          `and(status.not.in.(closed,completed),created_at.gte.${fromIso},created_at.lte.${toIso})`
      );
    for (const col of orderColumns) {
      query = query.order(col, { ascending: true });
    }
    if (cursor) query = applyKeysetCursor(query, orderColumns, cursor);
    return query;
  }, orderColumns);
}

// Fixes the Task Board's search blind spot (2026-12-18, owner-flagged while auditing the board for
// pagination): CrossTeamTaskBoard's search box only ever filters `tasks` already loaded in the
// browser (the 14-day window from fetchTasksWindowed + whatever ensureTasksInDateRange has
// backfilled) — a real match outside that window silently returns nothing, no error, nothing to
// suggest the task exists. This does NOT replace that client-side filter (still the one that
// decides what's shown); it only makes sure a genuine match is loaded into `tasks` state FIRST, by
// searching title/description/client-name/assignee-name directly against the database, unbounded
// by any date window — same three fields the client-side filter already matches on, just run as a
// real query instead of assumed to already be in memory.
//
// RLS-scoped throughout (uses the caller's own `client`, same as every other fetch here) — a
// search can only ever surface tasks the caller could already see.
//
// Deliberately capped and gated by the caller (see CrossTeamTaskBoard's debounced, 2-char-minimum
// call site) rather than here, since this does 1-3 extra round trips per call (clients/users
// name lookups) and must never fire on every keystroke against an unbounded query — treat this as
// "expensive, call sparingly," not a type-ahead primitive.
export async function searchTasksAcrossAllTime<T extends { id: string; client_id: string | null }>(
  client: SupabaseClient,
  query: string,
  select: string = '*'
): Promise<{ data: T[] | null; error: { message?: string } | null }> {
  const likeQuery = `%${query.replace(/[%_]/g, (m) => `\\${m}`)}%`;
  const byId = new Map<string, T>();
  let firstError: { message?: string } | null = null;

  const collect = (rows: T[] | null, error: { message?: string } | null) => {
    if (error && !firstError) firstError = error;
    for (const row of rows || []) byId.set(row.id, row);
  };

  // 1) Direct title/description match.
  const titleDescRes = await client
    .from('tasks')
    .select(select)
    .or(`title.ilike.${likeQuery},description.ilike.${likeQuery}`)
    .limit(200);
  collect((titleDescRes.data as unknown as T[] | null) || null, titleDescRes.error);

  // 2) Client-name match -> matching client ids -> their tasks.
  const clientsRes = await client.from('clients').select('id').ilike('name', likeQuery).limit(50);
  if (clientsRes.error) {
    if (!firstError) firstError = clientsRes.error;
  } else {
    const clientIds = (clientsRes.data || []).map((c) => (c as { id: string }).id);
    if (clientIds.length > 0) {
      const byClientRes = await client.from('tasks').select(select).in('client_id', clientIds).limit(200);
      collect((byClientRes.data as unknown as T[] | null) || null, byClientRes.error);
    }
  }

  // 3) Assignee-name match -> matching user ids -> their assigned task ids -> those tasks.
  const usersRes = await client.from('users').select('id').ilike('name', likeQuery).limit(50);
  if (usersRes.error) {
    if (!firstError) firstError = usersRes.error;
  } else {
    const userIds = (usersRes.data || []).map((u) => (u as { id: string }).id);
    if (userIds.length > 0) {
      const assigneesRes = await client.from('task_assignees').select('task_id').in('user_id', userIds).limit(500);
      if (assigneesRes.error) {
        if (!firstError) firstError = assigneesRes.error;
      } else {
        const taskIds = Array.from(new Set((assigneesRes.data || []).map((a) => (a as { task_id: string }).task_id)));
        if (taskIds.length > 0) {
          const byAssigneeRes = await client.from('tasks').select(select).in('id', taskIds).limit(200);
          collect((byAssigneeRes.data as unknown as T[] | null) || null, byAssigneeRes.error);
        }
      }
    }
  }

  return { data: Array.from(byId.values()), error: byId.size > 0 ? null : firstError };
}

// --- Task Board pagination, step 1 of several (2026-12-18, owner-requested after the search-blind-
// spot fix above): a real server-side query builder for CrossTeamTaskBoard's filters, so a future
// paginated Table view can ask the database for one page of matching tasks instead of filtering an
// already-fully-loaded array in the browser (today's `filteredTasks` in CrossTeamTaskBoard.tsx).
//
// This function is NOT wired into the UI yet — that is the next step, once this is reviewed. It
// exists on its own first so it can be tested independently of any rendering change, same reasoning
// as searchTasksAcrossAllTime above.
//
// Deliberately narrower than CrossTeamTaskBoard's full filter set for this first pass — covers every
// filter that maps cleanly onto columns or a simple join, and leaves out the ones that need more
// design work so this doesn't quietly ship wrong results:
//   - COVERED: status, client, priority, team (literal tasks.team column only), assignee (ANY of
//     selected, via task_assignees), platform (ANY of selected, via task_platform_links), due/
//     completed date range (same OR semantics as the client-side filter), quickFilter's 'unassigned'
//     and 'my_tasks' (created_by OR assignee match), and 'overdue' (mirrors
//     isTaskOverdueForAssignee in employeeWork.ts exactly: workload-open status, revision_count = 0
//     or null, due_date < today).
//   - NOT YET COVERED (falls back to "no filter" if passed — caller must not rely on these yet):
//     the 'Creative' synthetic team value (assignee-role-scoped, not a tasks.team value), the
//     "team OR any assignee's team" half of the plain team filter (only the literal tasks.team
//     column is matched here), quickFilter 'due_soon', the free-text search filter (already solved
//     separately by searchTasksAcrossAllTime), and the userVisibleTasks "my_team" visibility-scope
//     layer that CrossTeamTaskBoard applies before its own filters even run (RLS already restricts
//     to what the caller may see at all; this pre-filter is a stricter, board-specific narrowing on
//     top of that and still needs its own design before being pushed server-side).
//   - Ordering: paginated by `id` ascending (keyset, same applyKeysetCursor technique as
//     fetchPaginatedRows above) for this first version — simple and stable, but NOT the due-
//     date/priority ordering the real Table view will want. Sortable-column pagination is follow-up
//     work once this is wired into a view.
//
// 2026-12-22 (owner-requested, same conversation that designed the Kanban-aware split below):
// switched the ordering/cursor column from `id` to `task_number`. `tasks.id` is `'tsk-' ||
// gen_random_uuid()` (see create_task_copy in 20261105000000_task_assignees_rpcs.sql) — a random
// string with NO relationship to creation order, so sorting by it (ascending OR descending) would
// have put tasks in an arbitrary, meaningless order, not "newest first" as the owner wants. By
// contrast, `task_number` (20261222300000_task_number.sql) is a plain integer backed by a real
// Postgres sequence, assigned in strictly increasing order at insert time — ordering by it
// descending is exactly "newest first" with no ambiguity, and it's already indexed via its own
// unique constraint, so it costs the same as `id` did for keyset seeking.
export interface TaskBoardFilterParams {
  status?: TaskStatus | 'all';
  clientId?: string | 'all';
  priority?: TaskPriority | 'all';
  /** Literal tasks.team match only — see "NOT YET COVERED" above for 'Creative' and assignee-team matching. */
  team?: string | 'all';
  /** Matches ANY of the given assignees (empty/omitted = no filter). */
  assigneeIds?: string[];
  /** Matches ANY of the given platforms (empty/omitted = no filter). */
  platformIds?: string[];
  /** Same semantics as CrossTeamTaskBoard's resolvedDateRangeFilter: due_date in range OR completed_at's local date in range. */
  dateRange?: { start: string; end: string } | null;
  quickFilter?: 'all' | 'unassigned' | 'my_tasks' | 'overdue';
  /** Required when quickFilter is 'my_tasks'. */
  currentUserId?: string;
  /** Required when quickFilter is 'overdue' — the caller's local "today" (YYYY-MM-DD), same as todayStr in CrossTeamTaskBoard.tsx. */
  todayStr?: string;
}

const TASK_BOARD_WORKLOAD_OPEN_STATUSES: TaskStatus[] = ['todo', 'in_progress', 'blocked', 'edit'];

// Every column CrossTeamTaskBoard's Kanban view renders (its own `columns` array) — used below to
// default fetchTaskBoardColumnsPage's per-column split when the caller doesn't pass a narrower list
// (e.g. a single status already picked via filters.status).
const TASK_BOARD_ALL_COLUMNS: TaskStatus[] = ['todo', 'in_progress', 'completed', 'closed', 'blocked', 'edit'];

// Resolves the two "matches ANY of these" filters (assignee, platform) and the "unassigned"
// anti-join into plain task-id lists, shared by fetchTasksFilteredPage and
// fetchTaskBoardColumnsPage below so this isn't duplicated per status column — these three lookups
// don't depend on which status is being queried, so they're done exactly once per page/request
// regardless of how many per-column queries follow.
async function resolveTaskBoardCandidateIds(
  client: SupabaseClient,
  filters: TaskBoardFilterParams
): Promise<{
  assigneeTaskIds: string[] | null;
  platformTaskIds: string[] | null;
  excludeAssignedIds: string[] | null;
  /** Set when an ANY-match filter resolved to zero candidates — the page is empty, no queries needed. */
  empty: boolean;
  error: { message?: string } | null;
}> {
  const none = { assigneeTaskIds: null, platformTaskIds: null, excludeAssignedIds: null, empty: false, error: null };

  let assigneeTaskIds: string[] | null = null;
  if (filters.assigneeIds && filters.assigneeIds.length > 0) {
    const res = await client.from('task_assignees').select('task_id').in('user_id', filters.assigneeIds).limit(2000);
    if (res.error) return { ...none, error: res.error };
    assigneeTaskIds = Array.from(new Set((res.data || []).map((r) => (r as { task_id: string }).task_id)));
    if (assigneeTaskIds.length === 0) return { ...none, empty: true };
  }

  let platformTaskIds: string[] | null = null;
  if (filters.platformIds && filters.platformIds.length > 0) {
    const res = await client
      .from('task_platform_links')
      .select('task_id')
      .in('platform_id', filters.platformIds)
      .limit(2000);
    if (res.error) return { ...none, error: res.error };
    platformTaskIds = Array.from(new Set((res.data || []).map((r) => (r as { task_id: string }).task_id)));
    if (platformTaskIds.length === 0) return { ...none, empty: true };
  }

  // "Unassigned" is an anti-join (id NOT IN any task_assignees row) rather than an ANY-match, so it's
  // built as its own exclusion list instead of reusing assigneeTaskIds above. Supabase/PostgREST
  // support a real `not(...).in(...)` filter (unlike a plain `.in()`, which can only express
  // "is one of these"), so this is a correct exclusion, not an approximation — but it does mean
  // fetching every currently-assigned task_id up front; fine at current table volume, revisit if
  // this becomes the slow part once wired in and measured.
  let excludeAssignedIds: string[] | null = null;
  if (filters.quickFilter === 'unassigned') {
    const res = await client.from('task_assignees').select('task_id').limit(10000);
    if (res.error) return { ...none, error: res.error };
    excludeAssignedIds = Array.from(new Set((res.data || []).map((r) => (r as { task_id: string }).task_id)));
  }

  return { assigneeTaskIds, platformTaskIds, excludeAssignedIds, empty: false, error: null };
}

// Applies every TaskBoardFilterParams filter EXCEPT `status` (the caller decides status handling —
// fetchTasksFilteredPage applies it directly; fetchTaskBoardColumnsPage applies one specific column
// per per-status query instead) and except ordering/pagination (also caller-decided). Shared so the
// two functions below can't silently drift apart on what a given filter means.
function applyTaskBoardCommonFilters<Q extends { eq: Function; or: Function; in: Function; not: Function; lt: Function }>(
  query: Q,
  filters: TaskBoardFilterParams,
  candidates: {
    assigneeTaskIds: string[] | null;
    platformTaskIds: string[] | null;
    excludeAssignedIds: string[] | null;
  }
): Q {
  let q = query;
  if (filters.clientId && filters.clientId !== 'all') q = q.eq('client_id', filters.clientId);
  if (filters.priority && filters.priority !== 'all') q = q.eq('priority', filters.priority);
  if (filters.team && filters.team !== 'all' && filters.team !== 'Creative') q = q.eq('team', filters.team);

  if (filters.dateRange) {
    // 2026-12-27 (owner-requested): mirrors CrossTeamTaskBoard's createdMatch/completedMatch OR
    // exactly — due_date dropped entirely (unreliable, rarely-edited placeholder), matching instead
    // on created_at OR completed_at. This function is shared by fetchTasksFilteredPage AND
    // fetchTaskBoardColumnsPage, so without this fix the paginated Kanban board (the default view
    // for most users — see boardPaginationSupported) would have kept filtering by due_date server-
    // side even after the client-side filter below was fixed, silently reintroducing the exact same
    // "open task with no due_date never matches" bug one layer down. Server-side completed_at/
    // created_at comparison is by UTC date (comparing a timestamptz column's ::date) rather than the
    // browser's local calendar day — can disagree with the client-side filter near a day boundary.
    // Acceptable for this first pass; flagged rather than silently assumed identical.
    const { start, end } = filters.dateRange;
    q = q.or(
      `and(created_at.gte.${start}T00:00:00,created_at.lte.${end}T23:59:59.999),and(completed_at.gte.${start}T00:00:00,completed_at.lte.${end}T23:59:59.999)`
    );
  }

  if (filters.quickFilter === 'my_tasks' && filters.currentUserId) {
    const ids = candidates.assigneeTaskIds || [];
    q = q.or(`created_by.eq.${filters.currentUserId},id.in.(${['__none__', ...ids].join(',')})`);
  }

  if (filters.quickFilter === 'overdue' && filters.todayStr) {
    q = q
      .in('status', TASK_BOARD_WORKLOAD_OPEN_STATUSES)
      .or('revision_count.is.null,revision_count.eq.0')
      .lt('due_date', filters.todayStr)
      .not('due_date', 'is', null);
  }

  if (candidates.assigneeTaskIds) q = q.in('id', candidates.assigneeTaskIds);
  if (candidates.platformTaskIds) q = q.in('id', candidates.platformTaskIds);
  if (candidates.excludeAssignedIds && candidates.excludeAssignedIds.length > 0) {
    q = q.not('id', 'in', `(${candidates.excludeAssignedIds.join(',')})`);
  }

  return q;
}

export async function fetchTasksFilteredPage<T extends { id: string; task_number?: number | null }>(
  client: SupabaseClient,
  filters: TaskBoardFilterParams,
  cursor: number | null,
  pageSize: number = 50,
  select: string = '*'
): Promise<{ data: T[] | null; error: { message?: string } | null }> {
  const candidates = await resolveTaskBoardCandidateIds(client, filters);
  if (candidates.error) return { data: null, error: candidates.error };
  if (candidates.empty) return { data: [], error: null };

  let query = client.from('tasks').select(select);
  if (filters.status && filters.status !== 'all') query = query.eq('status', filters.status);
  query = applyTaskBoardCommonFilters(query, filters, candidates);

  // Newest-first: task_number is a real, strictly-increasing Postgres sequence (unlike `id`, a
  // random string — see the 2026-12-22 note above this interface), so "next page" is "everything
  // with a SMALLER task_number than the last row of the previous page" — a plain `.lt()`, not the
  // `.gt()` an ascending cursor would use.
  if (cursor != null) query = query.lt('task_number', cursor);
  query = query.order('task_number', { ascending: false }).limit(pageSize);

  const { data, error } = await query;
  return { data: (data as unknown as T[] | null) || null, error };
}

// --- Kanban-aware pagination (2026-12-22, same owner conversation as the task_number switch above).
//
// Problem fetchTasksFilteredPage alone doesn't solve for the Kanban board specifically: a single
// newest-first page is dominated by whichever status tasks start in ('todo' — every task is created
// with status='todo', see create_task_copy) and starves columns a task only reaches after aging
// (in_progress/completed/closed) — those would look empty for several pages even though plenty of
// matching rows exist, just with smaller task_numbers. Confirmed and deliberately accepted by the
// owner as the trade-off of per-board (not per-column) paging.
//
// Fix: one "page" = one small slice PER STATUS COLUMN, fetched in parallel and merged, each column
// keeping its own independent keyset cursor (a task_number boundary) so "load next page" advances
// every column together while each one's position within its own status is unaffected by how many
// rows the other columns have. The board still shows one "page N" to the user (Next/Previous), but
// under the hood it's N small per-column queries, not one shared cursor across statuses.
export interface TaskBoardColumnsPageResult<T> {
  /** This page's rows for that column, newest (largest task_number) first. */
  data: T[];
  /** Pass this back as that column's next cursor to get the following page; null = no more rows. */
  nextCursor: number | null;
  hasMore: boolean;
}

function splitPageSizeAcrossColumns(pageSize: number, columnCount: number): number[] {
  // Fair split: every column gets at least floor(pageSize / columnCount); the remainder (pageSize
  // mod columnCount) is handed one-each to the first columns so the total adds up to exactly
  // pageSize rather than quietly under-filling the page by a few rows.
  const base = Math.floor(pageSize / columnCount);
  const remainder = pageSize % columnCount;
  return Array.from({ length: columnCount }, (_, i) => base + (i < remainder ? 1 : 0));
}

export async function fetchTaskBoardColumnsPage<T extends { id: string; task_number?: number | null }>(
  client: SupabaseClient,
  filters: TaskBoardFilterParams,
  cursors: Partial<Record<TaskStatus, number | null>>,
  pageSize: number = 50,
  select: string = '*',
  columns?: TaskStatus[]
): Promise<{ data: Record<TaskStatus, TaskBoardColumnsPageResult<T>> | null; error: { message?: string } | null }> {
  // A caller that already narrowed to one specific status (filters.status) only has one real
  // column to split across — splitting pageSize across all 6 anyway would under-fill that single
  // column's page for no reason.
  const effectiveColumns = columns ?? (filters.status && filters.status !== 'all' ? [filters.status] : TASK_BOARD_ALL_COLUMNS);

  const candidates = await resolveTaskBoardCandidateIds(client, filters);
  if (candidates.error) return { data: null, error: candidates.error };
  if (candidates.empty) {
    const empty = Object.fromEntries(
      effectiveColumns.map((col) => [col, { data: [], nextCursor: null, hasMore: false }])
    ) as Record<TaskStatus, TaskBoardColumnsPageResult<T>>;
    return { data: empty, error: null };
  }

  const perColumnLimits = splitPageSizeAcrossColumns(pageSize, effectiveColumns.length);

  const results = await Promise.all(
    effectiveColumns.map(async (status, i) => {
      const limit = perColumnLimits[i];
      let query = client.from('tasks').select(select).eq('status', status);
      query = applyTaskBoardCommonFilters(query, filters, candidates);

      const cursor = cursors[status];
      if (cursor != null) query = query.lt('task_number', cursor);
      // Ask for one extra row to know whether there's a next page for THIS column, without a
      // separate count query — standard "limit + 1, then trim" technique.
      query = query.order('task_number', { ascending: false }).limit(limit + 1);

      const { data, error } = await query;
      return { status, limit, data: (data as unknown as T[] | null) || null, error };
    })
  );

  const firstError = results.find((r) => r.error)?.error || null;
  if (firstError) return { data: null, error: firstError };

  const byColumn = {} as Record<TaskStatus, TaskBoardColumnsPageResult<T>>;
  for (const { status, limit, data } of results) {
    const rows = data || [];
    const hasMore = rows.length > limit;
    const page = hasMore ? rows.slice(0, limit) : rows;
    const last = page[page.length - 1] as unknown as { task_number?: number | null } | undefined;
    // task_number is NOT NULL + unique at the DB level (20261222300000_task_number.sql) — the
    // `?? null` here only satisfies TypeScript's optional field, it's never actually expected to
    // fire for a real row.
    byColumn[status] = { data: page, nextCursor: hasMore && last ? last.task_number ?? null : null, hasMore };
  }

  return { data: byColumn, error: null };
}

// Dev-only: expose supabase globally for browser verification and direct security testing
if (viteEnv.DEV && typeof window !== 'undefined') {
  (window as any).supabase = supabase;
}


