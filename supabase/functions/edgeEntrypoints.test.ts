import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

type Handler = (request: Request) => Response | Promise<Response>;
const { createClient, callProvider, resolveProviderModel, recordUsage, recordCooldown, runRegistryTask } = vi.hoisted(() => ({
  createClient: vi.fn<(url: string, key: string) => unknown>(() => { throw new Error('Unexpected Supabase client.'); }),
  callProvider: vi.fn(),
  resolveProviderModel: vi.fn(() => 'fixture-model'),
  recordUsage: vi.fn(),
  recordCooldown: vi.fn(),
  runRegistryTask: vi.fn(),
}));
vi.mock('npm:@supabase/supabase-js@2.114.0', () => ({ createClient }));
vi.mock('./ai-router/providers/dispatch.ts', () => ({ callProvider, resolveProviderModel }));
vi.mock('./ai-router/providers/usageLog.ts', () => ({ recordUsage }));
vi.mock('./ai-router/providers/cooldown.ts', () => ({ recordCooldown }));
vi.mock('./ai-router/taskRunner.ts', () => ({ runRegistryTask }));

const allowedOrigin = 'http://localhost:3000';
const configuredEnv: Record<string, string> = {
  SUPABASE_URL: 'https://supabase.example',
  SUPABASE_ANON_KEY: 'test-anon-key',
  SUPABASE_SERVICE_ROLE_KEY: 'test-service-key',
};

const entryPoints = [
  {
    name: 'ai-router',
    enabledKey: 'AI_ROUTER_ENABLED',
    disabledMessage: 'AI router is disabled.',
    load: () => import('./ai-router/index.ts'),
  },
  {
    name: 'client-portal-design-files',
    enabledKey: 'CLIENT_PORTAL_DESIGN_FILES_ENABLED',
    disabledMessage: 'Client Portal design files are disabled.',
    load: () => import('./client-portal-design-files/index.ts'),
  },
  {
    name: 'client-portal-login-remove',
    enabledKey: 'CLIENT_PORTAL_LOGIN_REMOVAL_ENABLED',
    disabledMessage: 'Client portal login removal is disabled.',
    load: () => import('./client-portal-login-remove/index.ts'),
  },
  {
    name: 'employee-impersonation',
    enabledKey: 'EMPLOYEE_IMPERSONATION_ENABLED',
    disabledMessage: 'Impersonation is disabled.',
    load: () => import('./employee-impersonation/index.ts'),
  },
  {
    name: 'employee-invitation',
    enabledKey: 'EMPLOYEE_INVITATION_ENABLED',
    disabledMessage: 'Employee invitation is disabled.',
    load: () => import('./employee-invitation/index.ts'),
  },
  {
    name: 'employee-test-account',
    enabledKey: 'EMPLOYEE_TEST_ACCOUNT_SETUP_ENABLED',
    disabledMessage: 'Account setup is disabled.',
    load: () => import('./employee-test-account/index.ts'),
  },
];

async function loadHandler(load: () => Promise<unknown>, env: Record<string, string>) {
  const serve = vi.fn<(handler: Handler) => void>();
  vi.resetModules();
  vi.stubGlobal('Deno', { env: { get: (key: string) => env[key] }, serve });
  try {
    await load();
    expect(serve).toHaveBeenCalledTimes(1);
    return serve.mock.calls[0][0];
  } finally {
    vi.unstubAllGlobals();
  }
}

beforeEach(() => { vi.resetAllMocks(); });
afterEach(() => { vi.restoreAllMocks(); });

describe.each(entryPoints)('$name entry point', ({ name, enabledKey, disabledMessage, load }) => {
  const url = `https://edge.example/${name}`;
  let handler: Handler;

  beforeAll(async () => {
    handler = await loadHandler(load, { ...configuredEnv, [enabledKey]: 'false' });
  });

  afterEach(() => { expect(createClient).not.toHaveBeenCalled(); });

  it('responds to a preflight from the configured origin without caching', async () => {
    const response = await handler(new Request(url, { method: 'OPTIONS', headers: { Origin: allowedOrigin } }));

    expect(response.status).toBe(200);
    expect(response.headers.get('Access-Control-Allow-Origin')).toBe(allowedOrigin);
    expect(response.headers.get('Access-Control-Allow-Methods')).toBe('POST, OPTIONS');
    expect(response.headers.get('Vary')).toBe('Origin');
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(await response.json()).toEqual({ ok: true });
  });

  it('rejects an unconfigured origin without granting CORS access', async () => {
    const response = await handler(new Request(url, { method: 'OPTIONS', headers: { Origin: 'https://other.example' } }));

    expect(response.status).toBe(403);
    expect(response.headers.get('Access-Control-Allow-Origin')).toBeNull();
    expect(await response.json()).toEqual({ error: 'Origin not allowed.' });
  });

  it('rejects an unsupported HTTP method', async () => {
    const response = await handler(new Request(url, { method: 'GET' }));

    expect(response.status).toBe(405);
    expect(await response.json()).toEqual({ error: 'Method not allowed.' });
  });

  it('returns service unavailable when the feature is disabled', async () => {
    const response = await handler(new Request(url, { method: 'POST' }));

    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: disabledMessage });
  });

  it.each(Object.keys(configuredEnv))('returns service unavailable when enabled without %s', async (missingKey) => {
    const env = { ...configuredEnv, [enabledKey]: 'true' };
    delete env[missingKey];
    const withoutConfig = await loadHandler(load, env);
    const response = await withoutConfig(new Request(url, { method: 'POST' }));

    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: disabledMessage });
  });
});

async function runEnabled(name: string, input: unknown, env: Record<string, string> = {}, session: string | null = 'test-session') {
  const entry = entryPoints.find((candidate) => candidate.name === name);
  if (!entry) throw new Error(`Unknown test entry point: ${name}`);
  const handler = await loadHandler(entry.load, { ...configuredEnv, [entry.enabledKey]: 'true', ...env });
  return handler(new Request(`https://edge.example/${name}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(session && { Authorization: `Bearer ${session}` }) },
    body: JSON.stringify(input),
  }));
}

function result(data: unknown, error: { message: string } | null = null) {
  return { data, error };
}

function query(data: unknown, error: { message: string } | null = null) {
  const response = result(data, error);
  return Object.assign(Promise.resolve(response), {
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    in: vi.fn().mockReturnThis(),
    is: vi.fn().mockReturnThis(),
    order: vi.fn().mockReturnThis(),
    update: vi.fn().mockReturnThis(),
    delete: vi.fn().mockReturnThis(),
    maybeSingle: vi.fn().mockResolvedValue(response),
    insert: vi.fn().mockResolvedValue(response),
  });
}

function fromTables(tables: Record<string, ReturnType<typeof query>[]>) {
  return vi.fn((table: string) => {
    const next = tables[table]?.shift();
    if (!next) throw new Error(`Unexpected query for ${table}.`);
    return next;
  });
}

function mockClients(admin: unknown, rpc = vi.fn()) {
  const caller = { auth: { getUser: vi.fn().mockResolvedValue(result({ user: { id: 'actor-auth' } })) }, rpc };
  createClient.mockImplementation((_url, key) => {
    if (key === configuredEnv.SUPABASE_ANON_KEY) return caller;
    if (key === configuredEnv.SUPABASE_SERVICE_ROLE_KEY) return admin;
    throw new Error('Unexpected Supabase client key.');
  });
  return caller;
}

const actor = { id: 'actor', role: 'head_of_technical', deactivated_at: null };
const employee = {
  id: 'employee', name: 'Example Employee', email: 'employee@example.com', role: 'seo_agent',
  auth_id: 'employee-auth', deactivated_at: null,
};
const linkedAuth = { id: employee.auth_id, email: employee.email, email_confirmed_at: '2026-01-10T00:00:00Z' };

describe.each(entryPoints)('$name authentication', ({ name }) => {
  it.each([null, 'expired-test-session'])('rejects a missing or invalid session before querying data (%s)', async (session) => {
    const from = fromTables({});
    const caller = mockClients({ from });
    caller.auth.getUser.mockResolvedValue(result({ user: null }, { message: 'Session invalid' }));

    const response = await runEnabled(name, {}, { EMPLOYEE_INVITATION_REDIRECT_URL: allowedOrigin }, session);

    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: 'Authentication required.' });
    expect(caller.auth.getUser.mock.calls).toEqual(session ? [[session]] : []);
    expect(from).not.toHaveBeenCalled();
    expect(callProvider).not.toHaveBeenCalled();
  });
});

describe('request validation', () => {
  const invitationEnv = { EMPLOYEE_INVITATION_REDIRECT_URL: allowedOrigin };

  it.each(['ai-router', 'employee-impersonation', 'employee-invitation', 'employee-test-account'])(
    'denies %s to a deactivated employee before accessing any target data', async (name) => {
      const from = fromTables({ users: [query({ ...actor, deactivated_at: '2026-01-01' })] });
      mockClients({ from });

      const response = await runEnabled(name, {}, invitationEnv);

      expect(response.status).toBe(403);
      expect(from).toHaveBeenCalledExactlyOnceWith('users');
      expect(runRegistryTask).not.toHaveBeenCalled();
    },
  );

  it.each(['ai-router', 'client-portal-login-remove', 'employee-impersonation', 'employee-invitation', 'employee-test-account'])(
    'rejects missing required fields in %s before accessing any target data', async (name) => {
      const from = fromTables({ users: [query(actor)] });
      mockClients({ from });

      const response = await runEnabled(name, {}, invitationEnv);

      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({ error: 'Invalid request.' });
      expect(from).toHaveBeenCalledExactlyOnceWith('users');
    },
  );
});

describe('bounded Auth directory lookups', () => {
  it.each([
    { name: 'employee-invitation', input: { employeeId: employee.id }, error: 'Could not send the invitation.' },
    { name: 'employee-test-account', input: { action: 'status', employeeId: employee.id },
      error: 'Account setup failed. Check Auth and employee linkage before retrying.' },
  ])('stops %s when the directory limit is reached without finding a match', async ({ name, input, error }) => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const from = fromTables({ users: [query(actor), query({ ...employee, auth_id: null })] });
    const fixturePage = Array.from({ length: 200 }, () => ({ email: 'other@example.com' }));
    const listUsers = vi.fn().mockResolvedValue(result({ users: fixturePage }));
    const createUser = vi.fn();
    mockClients({ from, auth: { admin: { listUsers, createUser } } });

    const response = await runEnabled(name, input, { EMPLOYEE_INVITATION_REDIRECT_URL: allowedOrigin });

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error });
    expect(listUsers).toHaveBeenCalledTimes(100);
    expect(listUsers).toHaveBeenLastCalledWith({ page: 100, perPage: 200 });
    expect(createUser).not.toHaveBeenCalled();
  });
});

describe('client-portal-design-files execution', () => {
  it('returns signed files for design work only and omits attachments that could not be signed', async () => {
    const dated = { date: '2026-01-01', user_id: 'design-user' };
    const logs = query([
      { ...dated, id: 'design-task', linked_task_ids: ['video-task'] },
      { ...dated, id: 'design-by-user', linked_task_ids: null },
      { ...dated, id: 'non-design', linked_task_ids: ['seo-task'] },
    ]);
    const uploadedAt = '2026-01-01T12:00:00Z';
    const attachment = { filename: 'proof.png', mime_type: 'image/png', uploaded_at: uploadedAt };
    const attachments = query([
      { ...attachment, id: 'file-1', daily_log_id: 'design-task', storage_path: 'log/proof.png' },
      { ...attachment, id: 'file-2', daily_log_id: 'design-by-user', storage_path: 'log/missing.png' },
    ]);
    const from = fromTables({
      clients: [query({ id: 'client-1' })], daily_logs: [logs],
      users: [query([{ id: 'design-user', team: 'Creative & Design' }])],
      tasks: [query([{ id: 'video-task', team: 'Video Production' }, { id: 'seo-task', team: 'SEO' }])],
      daily_log_attachments: [attachments],
    });
    const signedUrl = 'https://files.example/signed-proof';
    const createSignedUrl = vi.fn().mockResolvedValueOnce(result({ signedUrl })).mockResolvedValueOnce(result(null));
    const storageFrom = vi.fn(() => ({ createSignedUrl }));
    mockClients({ from, storage: { from: storageFrom } });

    const response = await runEnabled('client-portal-design-files', { slug: 'example-client' });

    expect(response.status).toBe(200);
    expect(logs.eq).toHaveBeenCalledWith('client_id', 'client-1');
    expect(attachments.in).toHaveBeenCalledWith('daily_log_id', ['design-task', 'design-by-user']);
    expect(attachments.order).toHaveBeenCalledWith('uploaded_at', { ascending: false });
    expect(storageFrom).toHaveBeenCalledWith('daily-log-attachments');
    expect(createSignedUrl.mock.calls).toEqual([['log/proof.png', 600], ['log/missing.png', 600]]);
    expect(await response.json()).toEqual({ files: [{
      id: 'file-1', filename: 'proof.png', mimeType: 'image/png', uploadedAt, workDate: dated.date, signedUrl,
    }] });
  });

  it('skips storage for an authenticated user without a portal client mapping', async () => {
    const mapping = query(null);
    const from = fromTables({ client_portal_users: [mapping] });
    const storageFrom = vi.fn();
    const caller = mockClients({ from, storage: { from: storageFrom } });

    const response = await runEnabled('client-portal-design-files', {});

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ files: [] });
    expect(caller.auth.getUser).toHaveBeenCalledWith('test-session');
    expect(mapping.eq).toHaveBeenCalledWith('auth_id', 'actor-auth');
    expect(storageFrom).not.toHaveBeenCalled();
  });

  it('returns a controlled error when the client work-log query fails', async () => {
    mockClients({ from: fromTables({
      client_portal_users: [query({ client_id: 'client-1' })],
      daily_logs: [query(null, { message: 'Read failed' })],
    }) });

    const response = await runEnabled('client-portal-design-files', {});

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: 'Could not look up work logs.' });
  });

  it('returns an empty list without looking up attachments when none of the work logs belong to design', async () => {
    const from = fromTables({
      client_portal_users: [query({ client_id: 'client-1' })],
      daily_logs: [query([{ id: 'log-1', user_id: 'seo-user', date: '2026-01-01', linked_task_ids: [] }])],
      users: [query([{ id: 'seo-user', team: 'SEO' }])],
    });
    mockClients({ from });

    const response = await runEnabled('client-portal-design-files', {});

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ files: [] });
    expect(from).not.toHaveBeenCalledWith('daily_log_attachments');
  });

  it('returns a controlled error without signing files when the attachment lookup fails', async () => {
    const storageFrom = vi.fn();
    mockClients({ from: fromTables({
      client_portal_users: [query({ client_id: 'client-1' })],
      daily_logs: [query([{ id: 'log-1', user_id: 'design-user', date: '2026-01-01', linked_task_ids: [] }])],
      users: [query([{ id: 'design-user', team: 'Creative & Design' }])],
      daily_log_attachments: [query(null, { message: 'Read failed' })],
    }), storage: { from: storageFrom } });

    const response = await runEnabled('client-portal-design-files', {});

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: 'Could not look up design files.' });
    expect(storageFrom).not.toHaveBeenCalled();
  });

  it('returns an empty list without looking up teams when the client has no work logs', async () => {
    const from = fromTables({ client_portal_users: [query({ client_id: 'client-1' })], daily_logs: [query([])] });
    mockClients({ from });

    const response = await runEnabled('client-portal-design-files', {});

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ files: [] });
    expect(from.mock.calls).toEqual([['client_portal_users'], ['daily_logs']]);
  });

  it('returns an empty list for an unknown client link without reading work logs', async () => {
    const client = query(null);
    const from = fromTables({ clients: [client] });
    mockClients({ from });

    const response = await runEnabled('client-portal-design-files', { slug: 'unknown-client' });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ files: [] });
    expect(client.eq).toHaveBeenCalledWith('portal_slug', 'unknown-client');
    expect(from).toHaveBeenCalledExactlyOnceWith('clients');
  });

  it('skips attachments when team metadata is unavailable', async () => {
    const logs = query([{ id: 'log-1', user_id: 'user-1', date: '2026-01-01', linked_task_ids: ['task-1'] }]);
    const from = fromTables({ client_portal_users: [query({ client_id: 'client-1' })],
      daily_logs: [logs], users: [query(null)], tasks: [query(null)] });
    mockClients({ from });

    const response = await runEnabled('client-portal-design-files', {});

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ files: [] });
    expect(from).not.toHaveBeenCalledWith('daily_log_attachments');
  });

  it('uses the linked task team when a work log has no author', async () => {
    const logs = query([{ id: 'log-1', user_id: null, date: '2026-01-01', linked_task_ids: ['task-1'] }]);
    const attachments = query([]);
    const from = fromTables({ clients: [query({ id: 'client-1' })], daily_logs: [logs],
      tasks: [query([{ id: 'task-1', team: 'Video Production' }])], daily_log_attachments: [attachments] });
    mockClients({ from });

    const response = await runEnabled('client-portal-design-files', { slug: 'example-client' });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ files: [] });
    expect(from).not.toHaveBeenCalledWith('users');
    expect(attachments.in).toHaveBeenCalledWith('daily_log_id', ['log-1']);
  });
});

describe('client-portal-login-remove execution', () => {
  const input = { clientId: 'client-1' };

  it('removes linked and unlinked rows and accepts an Auth user that was already deleted', async () => {
    const removeRows = query(null);
    const from = fromTables({
      users: [query(actor)], clients: [query({ id: input.clientId })],
      client_portal_users: [query([{ id: 'row-1', auth_id: 'portal-auth' }, { id: 'row-2', auth_id: null }]), removeRows],
    });
    const deleteUser = vi.fn().mockResolvedValue(result(null, { message: 'User not found' }));
    mockClients({ from, auth: { admin: { deleteUser } } });

    const response = await runEnabled('client-portal-login-remove', input);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ removed: 2 });
    expect(deleteUser).toHaveBeenCalledExactlyOnceWith('portal-auth');
    expect(removeRows.delete).toHaveBeenCalledTimes(1);
    expect(removeRows.eq).toHaveBeenCalledWith('client_id', input.clientId);
  });

  it.each(['Storage unavailable', ''])('keeps the portal rows when Auth deletion fails (message: %j)', async (message) => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const removeRows = query(null);
    const from = fromTables({
      users: [query(actor)], clients: [query({ id: input.clientId })],
      client_portal_users: [query([{ id: 'row-1', auth_id: 'portal-auth' }]), removeRows],
    });
    const deleteUser = vi.fn().mockResolvedValue(result(null, { message }));
    mockClients({ from, auth: { admin: { deleteUser } } });

    const response = await runEnabled('client-portal-login-remove', input);

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: 'Could not remove the portal login.' });
    expect(removeRows.delete).not.toHaveBeenCalled();
  });

  it('returns zero for a client with no portal logins', async () => {
    const from = fromTables({ users: [query(actor)], clients: [query({ id: input.clientId })], client_portal_users: [query([])] });
    mockClients({ from });

    const response = await runEnabled('client-portal-login-remove', input);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ removed: 0 });
  });

  it('denies a caller without the required role before accessing client records', async () => {
    const from = fromTables({ users: [query({ ...actor, role: 'seo_agent' })] });
    mockClients({ from });

    const response = await runEnabled('client-portal-login-remove', input);

    expect(response.status).toBe(403);
    expect(from).toHaveBeenCalledExactlyOnceWith('users');
  });

  it('stops when the client record no longer exists', async () => {
    const from = fromTables({ users: [query(actor)], clients: [query(null)] });
    mockClients({ from });

    const response = await runEnabled('client-portal-login-remove', input);

    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: 'Client not found.' });
    expect(from).not.toHaveBeenCalledWith('client_portal_users');
  });

  it('reports a database cleanup failure after the linked Auth record was removed', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const removeRows = query(null, { message: 'Database unavailable' });
    const from = fromTables({
      users: [query(actor)], clients: [query({ id: input.clientId })],
      client_portal_users: [query([{ id: 'row-1', auth_id: 'portal-auth' }]), removeRows],
    });
    const deleteUser = vi.fn().mockResolvedValue(result(null));
    mockClients({ from, auth: { admin: { deleteUser } } });

    const response = await runEnabled('client-portal-login-remove', input);

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: 'Could not remove the portal login.' });
    expect(deleteUser).toHaveBeenCalledExactlyOnceWith('portal-auth');
    expect(deleteUser.mock.invocationCallOrder[0]).toBeLessThan(removeRows.delete.mock.invocationCallOrder[0]);
  });

  it('does not delete anything when the portal login lookup fails', async () => {
    const deletedRows = query(null);
    const from = fromTables({ users: [query(actor)], clients: [query({ id: input.clientId })],
      client_portal_users: [query(null, { message: 'Read failed' }), deletedRows] });
    const deleteUser = vi.fn();
    mockClients({ from, auth: { admin: { deleteUser } } });

    const response = await runEnabled('client-portal-login-remove', input);

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: "Could not look up this client's portal login." });
    expect(deleteUser).not.toHaveBeenCalled();
    expect(deletedRows.delete).not.toHaveBeenCalled();
  });
});

describe('employee-impersonation execution', () => {
  const input = { action: 'start', employeeId: employee.id };

  it.each([
    { auditError: null, status: 200 },
    { auditError: { message: 'Write failed' }, status: 500 },
  ])('returns a mock session only after recording its audit row ($status)', async ({ auditError, status }) => {
    const audit = query(null, auditError);
    const from = fromTables({ users: [query(actor), query(employee)], impersonation_sessions: [audit] });
    const getUserById = vi.fn().mockResolvedValue(result({ user: linkedAuth }));
    const generateLink = vi.fn().mockResolvedValue(result({ properties: { hashed_token: 'test-only-token' } }));
    mockClients({ from, auth: { admin: { getUserById, generateLink } } });

    const response = await runEnabled('employee-impersonation', input);
    const body = await response.json();

    expect(response.status).toBe(status);
    expect(audit.insert).toHaveBeenCalledExactlyOnceWith({
      id: expect.any(String), admin_user_id: actor.id, admin_auth_id: 'actor-auth',
      employee_id: employee.id, employee_auth_id: employee.auth_id,
    });
    if (auditError) {
      expect(body).toEqual({ error: 'Could not record the impersonation session; nothing was started.' });
    } else {
      expect(body).toEqual({ sessionId: audit.insert.mock.calls[0][0].id, hashedToken: 'test-only-token',
        employeeAuthId: employee.auth_id, employeeEmail: employee.email });
    }
  });

  it('stops before generating a link when the linked Auth account is disabled', async () => {
    const from = fromTables({ users: [query(actor), query(employee)] });
    const getUserById = vi.fn().mockResolvedValue(result({ user: { ...linkedAuth, banned_until: '2099-01-01T00:00:00Z' } }));
    const generateLink = vi.fn();
    mockClients({ from, auth: { admin: { getUserById, generateLink } } });

    const response = await runEnabled('employee-impersonation', input);

    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: 'Linked Auth account is disabled.' });
    expect(generateLink).not.toHaveBeenCalled();
  });

  it('requires manual review when the employee’s Auth record cannot be resolved', async () => {
    const from = fromTables({ users: [query(actor), query(employee)] });
    const getUserById = vi.fn().mockResolvedValue(result({ user: null }));
    const generateLink = vi.fn();
    mockClients({ from, auth: { admin: { getUserById, generateLink } } });

    const response = await runEnabled('employee-impersonation', input);

    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: 'Linked Auth account requires manual review.' });
    expect(generateLink).not.toHaveBeenCalled();
    expect(from).not.toHaveBeenCalledWith('impersonation_sessions');
  });

  it('does not record an impersonation session when the link cannot be generated', async () => {
    const from = fromTables({ users: [query(actor), query(employee)] });
    const getUserById = vi.fn().mockResolvedValue(result({ user: linkedAuth }));
    const generateLink = vi.fn().mockResolvedValue(result(null, { message: 'Link unavailable' }));
    mockClients({ from, auth: { admin: { getUserById, generateLink } } });

    const response = await runEnabled('employee-impersonation', input);

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: 'Could not generate an impersonation link.' });
    expect(from).not.toHaveBeenCalledWith('impersonation_sessions');
  });

  it('uses the work email when the linked Auth record has no email', async () => {
    const audit = query(null);
    const from = fromTables({ users: [query(actor), query(employee)], impersonation_sessions: [audit] });
    const getUserById = vi.fn().mockResolvedValue(result({ user: { id: employee.auth_id } }));
    const generateLink = vi.fn().mockResolvedValue(result({ properties: { hashed_token: 'test-only-token' } }));
    mockClients({ from, auth: { admin: { getUserById, generateLink } } });

    const response = await runEnabled('employee-impersonation', input);

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ employeeEmail: employee.email });
    expect(generateLink).toHaveBeenCalledExactlyOnceWith({ type: 'magiclink', email: employee.email });
    expect(audit.insert).toHaveBeenCalledTimes(1);
  });

  it.each([
    { target: null, status: 404, error: 'Employee not found.' },
    { target: { ...employee, deactivated_at: '2026-01-01' }, status: 409, error: 'Disabled employees cannot be impersonated.' },
    { target: { ...employee, auth_id: null }, status: 409, error: 'Employee has no linked Auth account yet.' },
    { target: { ...employee, email: null }, status: 409, error: 'Employee has no work email on file.' },
  ])('rejects an ineligible employee before calling Auth admin ($error)', async ({ target, status, error }) => {
    const from = fromTables({ users: [query(actor), query(target)] });
    const getUserById = vi.fn();
    mockClients({ from, auth: { admin: { getUserById } } });

    const response = await runEnabled('employee-impersonation', input);

    expect(response.status).toBe(status);
    expect(await response.json()).toEqual({ error });
    expect(getUserById).not.toHaveBeenCalled();
  });
});

describe('employee-invitation execution', () => {
  const input = { employeeId: employee.id };
  const env = { EMPLOYEE_INVITATION_REDIRECT_URL: allowedOrigin };
  const verificationUrl = 'https://supabase.example/verify?request=test';

  it.each([linkedAuth.email, undefined])('wraps the recovery URL for an existing linked account (Auth email: %s)', async (email) => {
    const from = fromTables({ users: [query(actor), query(employee)] });
    const getUserById = vi.fn().mockResolvedValue(result({ user: { ...linkedAuth, email } }));
    const generateLink = vi.fn().mockResolvedValue(result({ properties: { action_link: verificationUrl } }));
    mockClients({ from, auth: { admin: { getUserById, generateLink } } });

    const response = await runEnabled('employee-invitation', input, env);
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body).toMatchObject({ authId: employee.auth_id, wasNewAccount: false });
    expect(new URL(body.actionLink).origin).toBe(allowedOrigin);
    expect(new URL(body.actionLink).searchParams.get('verify')).toBe(verificationUrl);
    expect(generateLink).toHaveBeenCalledExactlyOnceWith({
      type: 'recovery', email: employee.email, options: { redirectTo: allowedOrigin },
    });
  });

  it.each(['reuse', 'create'])('links an unlinked employee using the %s account path before issuing a recovery URL', async (operation) => {
    const linkRow = query(null);
    const from = fromTables({ users: [query(actor), query({ ...employee, auth_id: null }), linkRow] });
    const listUsers = vi.fn().mockResolvedValue(result({ users: operation === 'reuse' ? [linkedAuth] : [] }));
    const createUser = vi.fn().mockResolvedValue(result({ user: linkedAuth }));
    const generateLink = vi.fn().mockResolvedValue(result({ properties: { action_link: verificationUrl } }));
    mockClients({ from, auth: { admin: { listUsers, createUser, generateLink } } });

    const response = await runEnabled('employee-invitation', input, env);

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ authId: employee.auth_id, wasNewAccount: true });
    expect(createUser).toHaveBeenCalledTimes(operation === 'create' ? 1 : 0);
    expect(linkRow.update).toHaveBeenCalledWith({ auth_id: employee.auth_id });
    expect(linkRow.is).toHaveBeenCalledWith('auth_id', null);
    expect(linkRow.update.mock.invocationCallOrder[0]).toBeLessThan(generateLink.mock.invocationCallOrder[0]);
  });

  it('rejects an employee without a valid work email before invoking Auth admin', async () => {
    const from = fromTables({ users: [query(actor), query({ ...employee, email: 'invalid' })] });
    const generateLink = vi.fn();
    mockClients({ from, auth: { admin: { generateLink } } });

    const response = await runEnabled('employee-invitation', input, env);

    expect(response.status).toBe(409);
    expect(generateLink).not.toHaveBeenCalled();
  });

  it('does not issue an invitation when linking an existing Auth account fails', async () => {
    const link = query(null, { message: 'Write unavailable' });
    const from = fromTables({ users: [query(actor), query({ ...employee, auth_id: null }), link] });
    const listUsers = vi.fn().mockResolvedValue(result({ users: [linkedAuth] }));
    const generateLink = vi.fn();
    mockClients({ from, auth: { admin: { listUsers, generateLink } } });

    const response = await runEnabled('employee-invitation', input, env);

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: 'Could not link the new Auth account to this employee.' });
    expect(link.update).toHaveBeenCalledWith({ auth_id: employee.auth_id });
    expect(generateLink).not.toHaveBeenCalled();
  });

  it('returns a controlled error when Auth cannot generate the recovery link', async () => {
    const from = fromTables({ users: [query(actor), query(employee)] });
    const getUserById = vi.fn().mockResolvedValue(result({ user: linkedAuth }));
    const generateLink = vi.fn().mockResolvedValue(result(null, { message: 'Link unavailable' }));
    mockClients({ from, auth: { admin: { getUserById, generateLink } } });

    const response = await runEnabled('employee-invitation', input, env);

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: 'Could not generate an invitation link.' });
  });

  it('stops when the configured invitation redirect is not a supported origin', async () => {
    const response = await runEnabled('employee-invitation', input, {
      EMPLOYEE_INVITATION_REDIRECT_URL: 'https://unconfigured.example',
    });

    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: 'EMPLOYEE_INVITATION_REDIRECT_URL is missing or invalid.' });
    expect(createClient).not.toHaveBeenCalled();
  });

  it('does not link an employee or issue an invitation if creating the Auth record fails', async () => {
    const from = fromTables({ users: [query(actor), query({ ...employee, auth_id: null })] });
    const listUsers = vi.fn().mockResolvedValue(result({ users: [] }));
    const createUser = vi.fn().mockResolvedValue(result({ user: null }, { message: 'Create failed' }));
    const generateLink = vi.fn();
    mockClients({ from, auth: { admin: { listUsers, createUser, generateLink } } });

    const response = await runEnabled('employee-invitation', input, env);

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: 'Could not create the Auth account.' });
    expect(from.mock.calls).toEqual([['users'], ['users']]);
    expect(generateLink).not.toHaveBeenCalled();
  });

  it.each([
    { target: null, status: 404, error: 'Employee not found.' },
    { target: { ...employee, deactivated_at: '2026-01-01' }, status: 409, error: 'Disabled employees cannot be invited.' },
  ])('rejects an unavailable employee before requesting an invitation ($status)', async ({ target, status, error }) => {
    const from = fromTables({ users: [query(actor), query(target)] });
    const getUserById = vi.fn();
    const generateLink = vi.fn();
    mockClients({ from, auth: { admin: { getUserById, generateLink } } });

    const response = await runEnabled('employee-invitation', input, env);

    expect(response.status).toBe(status);
    expect(await response.json()).toEqual({ error });
    expect(getUserById).not.toHaveBeenCalled();
    expect(generateLink).not.toHaveBeenCalled();
  });

  it('leaves a missing linked Auth record for manual review instead of issuing an invitation', async () => {
    const from = fromTables({ users: [query(actor), query(employee)] });
    const getUserById = vi.fn().mockResolvedValue(result({ user: null }));
    const generateLink = vi.fn();
    mockClients({ from, auth: { admin: { getUserById, generateLink } } });

    const response = await runEnabled('employee-invitation', input, env);

    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: 'Linked Auth account requires manual review.' });
    expect(generateLink).not.toHaveBeenCalled();
  });

  it('stops after an Auth directory read error without attempting to create an account', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const from = fromTables({ users: [query(actor), query({ ...employee, auth_id: null })] });
    const listUsers = vi.fn().mockResolvedValue(result(null, { message: 'Directory unavailable' }));
    const createUser = vi.fn();
    mockClients({ from, auth: { admin: { listUsers, createUser } } });

    const response = await runEnabled('employee-invitation', input, env);

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: 'Could not send the invitation.' });
    expect(listUsers).toHaveBeenCalledExactlyOnceWith({ page: 1, perPage: 200 });
    expect(createUser).not.toHaveBeenCalled();
  });
});

describe('employee-test-account execution', () => {
  const pendingEmployee = { ...employee, auth_id: null };
  const protectedId = '00000000-0000-4000-8000-000000000001';
  const protectedEnv = {
    EMPLOYEE_TEST_PROTECTED_TOQA_AUTH_ID: protectedId,
    EMPLOYEE_TEST_PROTECTED_SHAHD_AUTH_ID: '00000000-0000-4000-8000-000000000002',
  };

  it('rejects a supplied password for the server-generated password action', async () => {
    const from = fromTables({ users: [query(actor)] });
    mockClients({ from });

    const response = await runEnabled('employee-test-account', {
      action: 'generate_test_password', employeeId: employee.id, password: 'test-fixture-input',
    }, protectedEnv);

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: 'Invalid request.' });
    expect(from).toHaveBeenCalledExactlyOnceWith('users');
  });

  it('reports a disabled linked Auth account as unavailable even for a status request', async () => {
    const from = fromTables({ users: [query(actor), query(employee)] });
    const getUserById = vi.fn().mockResolvedValue(result({ user: { ...linkedAuth, banned_until: '2099-01-01T00:00:00Z' } }));
    mockClients({ from, auth: { admin: { getUserById } } });

    const response = await runEnabled('employee-test-account', { action: 'status', employeeId: employee.id });

    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: 'Linked Auth account is disabled.' });
  });

  it('rejects setup without a valid employee email before searching the directory', async () => {
    const from = fromTables({ users: [query(actor), query({ ...pendingEmployee, email: 'invalid' })] });
    const listUsers = vi.fn();
    mockClients({ from, auth: { admin: { listUsers } } });

    const response = await runEnabled('employee-test-account', { action: 'setup', employeeId: employee.id });

    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: 'Employee has no valid work email; correct the profile before setup.' });
    expect(listUsers).not.toHaveBeenCalled();
  });

  it('reports an eligible unlinked employee as pending without creating an account', async () => {
    const from = fromTables({ users: [query(actor), query(pendingEmployee)] });
    const listUsers = vi.fn().mockResolvedValue(result({ users: [] }));
    const createUser = vi.fn();
    mockClients({ from, auth: { admin: { listUsers, createUser } } });

    const response = await runEnabled('employee-test-account', { action: 'status', employeeId: employee.id });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: 'pending' });
    expect(createUser).not.toHaveBeenCalled();
  });

  it('reports protected linked accounts as ready with password changes disabled', async () => {
    const from = fromTables({ users: [query(actor), query({ ...employee, auth_id: protectedId })] });
    const getUserById = vi.fn().mockResolvedValue(result({ user: { ...linkedAuth, id: protectedId } }));
    const updateUserById = vi.fn();
    mockClients({ from, auth: { admin: { getUserById, updateUserById } } });

    const response = await runEnabled('employee-test-account', { action: 'status', employeeId: employee.id }, protectedEnv);

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ status: 'ready', authId: protectedId,
      canGenerateTestPassword: false, testPasswordBlockReason: 'protected' });
    expect(updateUserById).not.toHaveBeenCalled();
  });

  it.each([
    { env: {}, canGenerateTestPassword: false, reason: 'configuration' },
    { env: protectedEnv, canGenerateTestPassword: true, reason: undefined },
  ])('reports password availability for a linked unprotected account ($canGenerateTestPassword)', async ({
    env, canGenerateTestPassword, reason,
  }) => {
    const from = fromTables({ users: [query(actor), query(employee)] });
    const authEmail = 'different@example.com';
    const getUserById = vi.fn().mockResolvedValue(result({ user: { ...linkedAuth, email: authEmail } }));
    const updateUserById = vi.fn();
    mockClients({ from, auth: { admin: { getUserById, updateUserById } } });

    const response = await runEnabled('employee-test-account', { action: 'status', employeeId: employee.id }, env);
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body).toMatchObject({ status: 'ready', authId: employee.auth_id, authEmail, emailMismatch: true, canGenerateTestPassword });
    expect(body.testPasswordBlockReason).toBe(reason);
    expect(updateUserById).not.toHaveBeenCalled();
  });

  it('rejects a password change for a protected test account', async () => {
    const from = fromTables({ users: [query(actor), query({ ...employee, auth_id: protectedId })] });
    const getUserById = vi.fn().mockResolvedValue(result({ user: { ...linkedAuth, id: protectedId } }));
    const updateUserById = vi.fn();
    mockClients({ from, auth: { admin: { getUserById, updateUserById } } });

    const response = await runEnabled('employee-test-account', { action: 'generate_test_password', employeeId: employee.id }, protectedEnv);

    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: "This employee's existing password is protected and cannot be changed here." });
    expect(updateUserById).not.toHaveBeenCalled();
  });

  it('leaves an existing unlinked Auth account for manual review during test account setup', async () => {
    const from = fromTables({ users: [query(actor), query(pendingEmployee)] });
    const listUsers = vi.fn().mockResolvedValue(result({ users: [linkedAuth] }));
    const createUser = vi.fn();
    mockClients({ from, auth: { admin: { listUsers, createUser } } });

    const response = await runEnabled('employee-test-account', { action: 'setup', employeeId: employee.id, password: 'mock-password-only' });

    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: 'An unlinked Auth account already uses this email. Manual review is required.' });
    expect(createUser).not.toHaveBeenCalled();
  });

  it('blocks password generation when account protection is unconfigured', async () => {
    const from = fromTables({ users: [query(actor), query(employee)] });
    const getUserById = vi.fn().mockResolvedValue(result({ user: linkedAuth }));
    const updateUserById = vi.fn();
    mockClients({ from, auth: { admin: { getUserById, updateUserById } } });

    const response = await runEnabled('employee-test-account', { action: 'generate_test_password', employeeId: employee.id });

    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: 'Protected employee Auth IDs are not configured.' });
    expect(updateUserById).not.toHaveBeenCalled();
  });

  it('rejects a short setup password without creating the test account', async () => {
    const from = fromTables({ users: [query(actor), query(pendingEmployee)] });
    const listUsers = vi.fn().mockResolvedValue(result({ users: [] }));
    const createUser = vi.fn();
    mockClients({ from, auth: { admin: { listUsers, createUser } } });

    const response = await runEnabled('employee-test-account', { action: 'setup', employeeId: employee.id, password: 'too-short' });

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: 'Temporary password must be 12–128 characters.' });
    expect(createUser).not.toHaveBeenCalled();
  });

  it('returns a controlled error when the Auth directory cannot be read during setup', async () => {
    const from = fromTables({ users: [query(actor), query(pendingEmployee)] });
    const listUsers = vi.fn().mockResolvedValue(result(null, { message: 'Directory unavailable' }));
    const createUser = vi.fn();
    mockClients({ from, auth: { admin: { listUsers, createUser } } });

    const response = await runEnabled('employee-test-account', { action: 'setup', employeeId: employee.id });

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: 'Account setup failed. Check Auth and employee linkage before retrying.' });
    expect(createUser).not.toHaveBeenCalled();
  });

  it.each([
    { target: null, status: 404, error: 'Employee not found.' },
    { target: { ...employee, deactivated_at: '2026-01-01' }, status: 409, error: 'Disabled employees cannot be tested.' },
    { target: pendingEmployee, status: 409, error: 'Employee has no linked Auth account.' },
  ])('rejects password generation when the employee is unavailable ($error)', async ({ target, status, error }) => {
    const from = fromTables({ users: [query(actor), query(target)] });
    const getUserById = vi.fn();
    const updateUserById = vi.fn();
    mockClients({ from, auth: { admin: { getUserById, updateUserById } } });

    const response = await runEnabled('employee-test-account', { action: 'generate_test_password', employeeId: employee.id }, protectedEnv);

    expect(response.status).toBe(status);
    expect(await response.json()).toEqual({ error });
    expect(getUserById).not.toHaveBeenCalled();
    expect(updateUserById).not.toHaveBeenCalled();
  });

  it.each([
    { authUser: null, error: 'Linked Auth account requires manual review.' },
    { authUser: { ...linkedAuth, email_confirmed_at: null }, error: 'Linked Auth email is unconfirmed; use the normal setup link.' },
  ])('reports a linked account that needs attention ($error)', async ({ authUser, error }) => {
    const from = fromTables({ users: [query(actor), query(employee)] });
    const getUserById = vi.fn().mockResolvedValue(result({ user: authUser }));
    mockClients({ from, auth: { admin: { getUserById } } });

    const response = await runEnabled('employee-test-account', { action: 'status', employeeId: employee.id });

    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error });
    expect(getUserById).toHaveBeenCalledExactlyOnceWith(employee.auth_id);
  });

  it('does not update the employee row when creating the test Auth account fails', async () => {
    const from = fromTables({ users: [query(actor), query(pendingEmployee)] });
    const listUsers = vi.fn().mockResolvedValue(result({ users: [] }));
    const createUser = vi.fn().mockResolvedValue(result({ user: null }, { message: 'Create failed' }));
    mockClients({ from, auth: { admin: { listUsers, createUser } } });

    const response = await runEnabled('employee-test-account', { action: 'setup', employeeId: employee.id, password: 'mock-password-only' });

    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: 'Could not create Auth account.' });
    expect(createUser).toHaveBeenCalledTimes(1);
    expect(from.mock.calls).toEqual([['users'], ['users']]);
  });

  it('does not change a password if the employee linkage changed after the first read', async () => {
    const from = fromTables({ users: [query(actor), query(employee), query({ auth_id: 'different-auth', deactivated_at: null })] });
    const getUserById = vi.fn().mockResolvedValue(result({ user: linkedAuth }));
    const updateUserById = vi.fn();
    mockClients({ from, auth: { admin: { getUserById, updateUserById } } });

    const response = await runEnabled('employee-test-account', { action: 'generate_test_password', employeeId: employee.id }, protectedEnv);

    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: 'Employee account changed. Check its status before retrying.' });
    expect(updateUserById).not.toHaveBeenCalled();
  });

  it.each([
    { updateError: null, status: 200 },
    { updateError: { message: 'Update failed' }, status: 500 },
  ])('returns a temporary password only after the simulated Auth update succeeds ($status)', async ({ updateError, status }) => {
    const from = fromTables({ users: [query(actor), query(employee), query({ auth_id: employee.auth_id, deactivated_at: null })] });
    const getUserById = vi.fn().mockResolvedValue(result({ user: linkedAuth }));
    const updateUserById = vi.fn<(id: string, attributes: { password: string }) => Promise<unknown>>()
      .mockResolvedValue(result(null, updateError));
    mockClients({ from, auth: { admin: { getUserById, updateUserById } } });

    const response = await runEnabled('employee-test-account', { action: 'generate_test_password', employeeId: employee.id }, protectedEnv);
    const body = await response.json();

    expect(response.status).toBe(status);
    expect(updateUserById).toHaveBeenCalledExactlyOnceWith(employee.auth_id, { password: expect.any(String) });
    if (updateError) {
      expect(body).toEqual({ error: 'Could not generate the temporary test password.' });
    } else {
      const password = updateUserById.mock.calls[0][1].password;
      expect(password).toHaveLength(28);
      expect(body).toMatchObject({ status: 'ready', authId: employee.auth_id, temporaryPassword: password });
    }
  });

  it.each([
    { linkResult: [{ id: employee.id }], currentLink: null, status: 200, cleanup: false },
    { linkResult: [], currentLink: 'different-auth', status: 409, cleanup: true },
    { linkResult: [], currentLink: employee.auth_id, status: 409, cleanup: false },
  ])('links a mock setup account and only cleans up a discarded Auth record ($status, cleanup: $cleanup)', async ({
    linkResult, currentLink, status, cleanup,
  }) => {
    const link = query(linkResult);
    const from = fromTables({ users: [query(actor), query(pendingEmployee), link, query({ auth_id: currentLink })] });
    const listUsers = vi.fn().mockResolvedValue(result({ users: [] }));
    const createUser = vi.fn().mockResolvedValue(result({ user: linkedAuth }));
    const deleteUser = vi.fn().mockResolvedValue(result(null));
    mockClients({ from, auth: { admin: { listUsers, createUser, deleteUser } } });

    const response = await runEnabled('employee-test-account', { action: 'setup', employeeId: employee.id, password: 'mock-password-only' });

    expect(response.status).toBe(status);
    expect(link.update).toHaveBeenCalledWith({ auth_id: employee.auth_id });
    expect(link.is.mock.calls).toEqual([['auth_id', null], ['deactivated_at', null]]);
    expect(deleteUser.mock.calls).toEqual(cleanup ? [[employee.auth_id]] : []);
    expect(await response.json()).toMatchObject(status === 200
      ? { status: 'ready', authId: employee.auth_id }
      : { error: 'Could not link Auth account. Check the employee status before retrying.' });
  });
});

describe('ai-router execution', () => {
  const legacyTask = 'PHASE1_TEST_GEMINI';
  const rewrite = {
    report_id: 'report-1', base_version_id: 'version-1', source_hash: 'source-1',
    current_text: 'Draft input', creator_note: 'Draft note', facts: ['Draft evidence'], audience: 'internal',
  };
  const savedVersion = { report_id: 'report-1', content_text: 'Saved report text' };
  const savedReport = {
    id: 'report-1', current_version_id: 'version-1', source_hash: 'source-1',
    archived_at: null, status: 'draft', creator_note: 'Saved note', type: 'client',
  };

  it('returns the legacy provider response and separately records usage metadata', async () => {
    const admin = { from: fromTables({ users: [query(actor)] }) };
    mockClients(admin);
    callProvider.mockResolvedValue({ text: 'Fixture output', provider: 'gemini', model: 'fixture-model', totalTokens: 42 });

    const response = await runEnabled('ai-router', { task: legacyTask, prompt: 'Summarize the fixture.' });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, text: 'Fixture output', provider: 'gemini', model: 'fixture-model' });
    expect(callProvider).toHaveBeenCalledExactlyOnceWith('gemini', { prompt: 'Summarize the fixture.', systemPrompt: undefined });
    expect(recordUsage).toHaveBeenCalledExactlyOnceWith(admin, expect.objectContaining({
      task: legacyTask, ok: true, totalTokens: 42, requestId: expect.any(String),
    }));
  });

  it.each(['fixture-model', ''])('returns a rate-limit response and records cooldown only for a known model (%j)', async (model) => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const admin = { from: fromTables({ users: [query(actor)] }) };
    mockClients(admin);
    resolveProviderModel.mockReturnValue(model);
    callProvider.mockImplementation(async () => {
      const { AiProviderError } = await import('./ai-router/types.ts');
      throw new AiProviderError('rate_limit', 'Quota reached', { reason: 'rpm', rateLimitHeaders: { retryAfter: '10' } });
    });

    const response = await runEnabled('ai-router', { task: legacyTask, prompt: 'Summarize the fixture.' });

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ ok: false, kind: 'rate_limit', reason: 'rpm' });
    expect(callProvider).toHaveBeenCalledTimes(1);
    expect(recordUsage).toHaveBeenCalledWith(admin, expect.objectContaining({ model: model || null, ok: false, kind: 'rate_limit' }));
    expect(recordCooldown.mock.calls).toEqual(model ? [[admin, expect.objectContaining({
      provider: 'gemini', model, reason: 'rpm', rateLimitHeaders: { retryAfter: '10' },
    })]] : []);
  });

  it.each(['fixture-model', ''])('records an unexpected provider failure with a generic response (%j)', async (model) => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const admin = { from: fromTables({ users: [query(actor)] }) };
    mockClients(admin);
    resolveProviderModel.mockReturnValue(model);
    callProvider.mockRejectedValue(new Error('Provider details for the server log'));

    const response = await runEnabled('ai-router', { task: legacyTask, prompt: 'Summarize the fixture.' });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: false, kind: 'error', message: 'Unexpected error.' });
    expect(recordUsage).toHaveBeenCalledExactlyOnceWith(admin, expect.objectContaining({ model: model || null, ok: false, kind: 'error' }));
    expect(recordCooldown).not.toHaveBeenCalled();
  });

  it('rejects a legacy task without a prompt before invoking the provider', async () => {
    mockClients({ from: fromTables({ users: [query(actor)] }) });

    const response = await runEnabled('ai-router', { task: legacyTask });

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: 'Invalid request.' });
    expect(callProvider).not.toHaveBeenCalled();
    expect(recordUsage).not.toHaveBeenCalled();
  });

  it.each([
    { input: { task: 'MISSING_TASK' }, status: 400, message: 'Unknown task "MISSING_TASK".' },
    { input: { task: 'WORK_ITEM_GROUP', detail: 'verbose' }, status: 400, message: 'detail must be "brief" or "detailed".' },
  ])('rejects unsupported task options before invoking a provider ($message)', async ({ input, status, message }) => {
    mockClients({ from: fromTables({ users: [query(actor)] }) });

    const response = await runEnabled('ai-router', input);

    expect(response.status).toBe(status);
    expect(await response.json()).toEqual({ error: message });
    expect(callProvider).not.toHaveBeenCalled();
    expect(runRegistryTask).not.toHaveBeenCalled();
  });

  it('passes a registry task to the runner and keeps its failure details in the response', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const admin = { from: fromTables({ users: [query(actor)] }) };
    mockClients(admin);
    const payload = { items: [{ id: 'item-1', text: 'Draft a summary' }] };
    const failure = { ok: false, task: 'WORK_ITEM_GROUP', stage: 'group', kind: 'error', message: 'Provider unavailable' };
    runRegistryTask.mockResolvedValue(failure);

    const response = await runEnabled('ai-router', { task: 'WORK_ITEM_GROUP', payload });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(failure);
    expect(runRegistryTask).toHaveBeenCalledExactlyOnceWith(expect.anything(), payload, 'ar', 'brief', admin, expect.any(String));
  });

  it('uses saved content and evidence when dispatching an authorized report rewrite', async () => {
    const sources = query([{ source_kind: 'daily_log', source_date: '2026-01-01', snapshot: { summary_text: 'Saved evidence' } }]);
    const from = fromTables({
      users: [query(actor)], report_content_versions: [query(savedVersion)], reports: [query(savedReport)], report_source_items: [sources],
    });
    const admin = { from };
    const rpc = vi.fn().mockResolvedValue(result(true));
    mockClients(admin, rpc);
    const output = { suggested_text: 'Revised saved text' };
    runRegistryTask.mockResolvedValue({ ok: true, task: 'REPORT_REWRITE', result: output, stages: [] });

    const response = await runEnabled('ai-router', { task: 'REPORT_REWRITE', payload: rewrite, language: 'en', detail: 'detailed' });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, task: 'REPORT_REWRITE', detail: 'detailed', result: output, stages: [] });
    expect(rpc).toHaveBeenCalledExactlyOnceWith('report_row_editable', { p_report_id: savedReport.id });
    expect(sources.eq).toHaveBeenCalledWith('report_id', savedReport.id);
    expect(runRegistryTask).toHaveBeenCalledExactlyOnceWith(expect.anything(), {
      ...rewrite, current_text: savedVersion.content_text, creator_note: savedReport.creator_note,
      audience: 'client', facts: ['Saved evidence'],
    }, 'en', 'detailed', admin, expect.any(String));
  });

  it('uses empty saved evidence and notes for an authorized internal report without either', async () => {
    const report = { ...savedReport, type: 'internal', creator_note: null };
    const from = fromTables({ users: [query(actor)], report_content_versions: [query(savedVersion)],
      reports: [query(report)], report_source_items: [query(null)] });
    const admin = { from };
    mockClients(admin, vi.fn().mockResolvedValue(result(true)));
    runRegistryTask.mockResolvedValue({ ok: true, task: 'REPORT_REWRITE', result: { suggested_text: 'Revised' }, stages: [] });

    const response = await runEnabled('ai-router', { task: 'REPORT_REWRITE', payload: rewrite });

    expect(response.status).toBe(200);
    expect(runRegistryTask).toHaveBeenCalledExactlyOnceWith(expect.anything(), {
      ...rewrite, current_text: savedVersion.content_text, creator_note: '', audience: 'internal', facts: [],
    }, 'ar', 'brief', admin, expect.any(String));
  });

  it.each([
    { report: { ...savedReport, current_version_id: 'version-2' }, status: 409, permissionChecked: false },
    { report: savedReport, status: 403, permissionChecked: true },
  ])('rejects stale or inaccessible rewrites before loading evidence ($status)', async ({ report, status, permissionChecked }) => {
    const from = fromTables({ users: [query(actor)], report_content_versions: [query(savedVersion)], reports: [query(report)] });
    const rpc = vi.fn().mockResolvedValue(result(false));
    mockClients({ from }, rpc);

    const response = await runEnabled('ai-router', { task: 'REPORT_REWRITE', payload: rewrite });

    expect(response.status).toBe(status);
    expect(rpc).toHaveBeenCalledTimes(permissionChecked ? 1 : 0);
    expect(from).not.toHaveBeenCalledWith('report_source_items');
    expect(runRegistryTask).not.toHaveBeenCalled();
  });

  it.each([
    { data: null, error: { message: 'Read failed' }, status: 503, body: {
      error: 'Report source evidence is unavailable.', code: 'REPORT_SOURCES_READ_FAILED',
    } },
    { data: [{ source_kind: 'daily_log', source_date: '2026-01-01', snapshot: null }], error: null,
      status: 422, body: { error: 'Saved report evidence cannot be safely rewritten.' } },
  ])('does not dispatch a rewrite when saved evidence is unreadable or invalid ($status)', async ({ data, error, status, body }) => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const from = fromTables({
      users: [query(actor)], report_content_versions: [query(savedVersion)], reports: [query(savedReport)],
      report_source_items: [query(data, error)],
    });
    const rpc = vi.fn().mockResolvedValue(result(true));
    mockClients({ from }, rpc);

    const response = await runEnabled('ai-router', { task: 'REPORT_REWRITE', payload: rewrite });

    expect(response.status).toBe(status);
    expect(await response.json()).toEqual(body);
    expect(runRegistryTask).not.toHaveBeenCalled();
  });

  it('rejects a rewrite without version identity before accessing report data', async () => {
    const from = fromTables({ users: [query(actor)] });
    mockClients({ from });

    const response = await runEnabled('ai-router', { task: 'REPORT_REWRITE', payload: { ...rewrite, base_version_id: '' } });

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: 'Invalid report rewrite request.' });
    expect(from).toHaveBeenCalledExactlyOnceWith('users');
    expect(runRegistryTask).not.toHaveBeenCalled();
  });

  it.each([
    { versionError: { message: 'Read failed' }, code: 'REPORT_VERSION_READ_FAILED', message: 'Report rewrite storage is not ready.' },
    { versionError: null, code: 'REPORT_PERMISSION_CHECK_FAILED', message: 'Report authorization is not ready.' },
  ])('stops a rewrite when required storage or permissions checks fail ($code)', async ({ versionError, code, message }) => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const from = fromTables({
      users: [query(actor)], report_content_versions: [query(savedVersion, versionError)], reports: [query(savedReport)],
    });
    const rpc = vi.fn().mockResolvedValue(result(null, { message: 'Permission lookup failed' }));
    mockClients({ from }, rpc);

    const response = await runEnabled('ai-router', { task: 'REPORT_REWRITE', payload: rewrite });

    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: message, code });
    expect(rpc).toHaveBeenCalledTimes(versionError ? 0 : 1);
    expect(from).not.toHaveBeenCalledWith('report_source_items');
    expect(runRegistryTask).not.toHaveBeenCalled();
  });
});
