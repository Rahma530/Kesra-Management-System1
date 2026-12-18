// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { BriefRepositoryView } from './BriefRepositoryView';
import type { BriefRecord, BriefRevisionRecord, ClientRecord, UserRecord } from '../types/database';

// New test file: BriefRepositoryView.tsx (246 lines) — next-largest untested file after
// PlatformManager.tsx finished. Confirmed standalone (mocked as a stub child in
// ServiceBriefsRoutingView.test.tsx). Mocks `./BriefFieldsReadOnly` (has its own dedicated test
// file) and `./BriefEditHistory` (a smaller embedded child, mocked here to keep this file's own
// tests focused — it will get its own dedicated test file in a later pass).
vi.mock('./BriefFieldsReadOnly', () => ({
  BriefFieldsReadOnly: ({ fields }: any) => <div data-testid="mock-brief-fields">{JSON.stringify(fields)}</div>,
}));
vi.mock('./BriefEditHistory', () => ({
  BriefEditHistory: ({ revisions }: any) => <div data-testid="mock-brief-history">{revisions.length} revisions</div>,
}));

function client(overrides: Partial<ClientRecord> = {}): ClientRecord {
  return {
    id: 'c1',
    name: 'Kesraa HQ',
    industry: 'Retail',
    services: ['seo'],
    other_services: [],
    ...overrides,
  } as ClientRecord;
}

function brief(overrides: Partial<BriefRecord> = {}): BriefRecord {
  return {
    id: 'b1',
    client_id: 'c1',
    service_type: 'seo',
    version: 1,
    submitted_by: 'u1',
    fields: { goal: 'Rank #1' },
    custom_field_defs: [],
    created_at: '2026-06-01T00:00:00Z',
    updated_at: '2026-06-01T00:00:00Z',
    ...overrides,
  } as BriefRecord;
}

function user(overrides: Partial<UserRecord> = {}): UserRecord {
  return { id: 'u1', name: 'Sara Agent', ...overrides } as UserRecord;
}

function baseProps(overrides: Partial<Parameters<typeof BriefRepositoryView>[0]> = {}) {
  return {
    clients: [client()],
    briefs: [],
    briefRevisions: [],
    users: [user()],
    briefFieldSchemas: { seo: [], social_media: [], media_buying: [], interface: [] } as any,
    onOpenFullDashboard: vi.fn(),
    onEnsureBriefThreadLoaded: vi.fn(),
    ...overrides,
  };
}

describe('BriefRepositoryView — empty state and filtering', () => {
  it('shows the empty-filters message when nothing matches', () => {
    render(<BriefRepositoryView {...baseProps({ clients: [] })} />);
    expect(screen.getByText('No briefs match the current filters.')).toBeInTheDocument();
  });

  it('filters clients by name and by industry (case-insensitive)', () => {
    const clients = [client({ id: 'c1', name: 'Kesraa HQ', industry: 'Retail' }), client({ id: 'c2', name: 'Fast Growth', industry: 'Tech' })];
    render(<BriefRepositoryView {...baseProps({ clients })} />);
    fireEvent.change(screen.getByPlaceholderText('Search clients or industry...'), { target: { value: 'tech' } });
    expect(screen.getByText('Fast Growth')).toBeInTheDocument();
    expect(screen.queryByText('Kesraa HQ')).not.toBeInTheDocument();
  });

  it('filters by service via the service chips', () => {
    const clients = [client({ services: ['seo', 'social_media'] })];
    render(<BriefRepositoryView {...baseProps({ clients })} />);
    expect(screen.getByText('SEO', { selector: 'span.font-bold' })).toBeInTheDocument();
    expect(screen.getByText('Social Media', { selector: 'span.font-bold' })).toBeInTheDocument();
    fireEvent.click(screen.getByText('SEO', { selector: 'button' }));
    expect(screen.getByText('SEO', { selector: 'span.font-bold' })).toBeInTheDocument();
    expect(screen.queryByText('Social Media', { selector: 'span.font-bold' })).not.toBeInTheDocument();
  });

  it('never shows a Graphic Design row, even though it is baseline for every client', () => {
    render(<BriefRepositoryView {...baseProps({ clients: [client({ services: [] })] })} />);
    expect(screen.queryByText(/Graphic Design/)).not.toBeInTheDocument();
  });

  it('filters by status (submitted vs missing)', () => {
    const clients = [client({ services: ['seo', 'social_media'] })];
    const briefs = [brief({ id: 'b1', service_type: 'seo' })];
    render(<BriefRepositoryView {...baseProps({ clients, briefs })} />);
    fireEvent.click(screen.getByText('submitted'));
    expect(screen.getByText(/SEO Brief/)).toBeInTheDocument();
    expect(screen.queryByText('Social Media', { selector: 'span.font-bold' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByText('missing'));
    expect(screen.queryByText(/SEO Brief/)).not.toBeInTheDocument();
    expect(screen.getByText('Social Media', { selector: 'span.font-bold' })).toBeInTheDocument();
  });

  it('drops a client entirely once its filtered service list becomes empty', () => {
    const clients = [client({ services: ['seo'] })];
    const briefs = [brief({ id: 'b1', service_type: 'seo' })];
    render(<BriefRepositoryView {...baseProps({ clients, briefs })} />);
    fireEvent.click(screen.getByText('missing')); // this client's only service (SEO) has a brief, so it has none "missing"
    expect(screen.getByText('No briefs match the current filters.')).toBeInTheDocument();
  });
});

describe('BriefRepositoryView — client header', () => {
  it('shows client name, industry (or "General Business" fallback), and initial', () => {
    const clients = [client({ name: 'Kesraa HQ', industry: null })];
    render(<BriefRepositoryView {...baseProps({ clients })} />);
    expect(screen.getByText('Kesraa HQ')).toBeInTheDocument();
    expect(screen.getByText('General Business')).toBeInTheDocument();
    expect(screen.getByText('K')).toBeInTheDocument();
  });

  it('calls onOpenFullDashboard with the client id', () => {
    const onOpenFullDashboard = vi.fn();
    render(<BriefRepositoryView {...baseProps({ onOpenFullDashboard })} />);
    fireEvent.click(screen.getByText('Open Full Dashboard'));
    expect(onOpenFullDashboard).toHaveBeenCalledWith('c1');
  });
});

describe('BriefRepositoryView — expanding a submitted brief', () => {
  it('shows version, submitter name, and a relative time; expands to show fields+history and calls onEnsureBriefThreadLoaded', () => {
    const onEnsureBriefThreadLoaded = vi.fn();
    const briefs = [brief({ version: 3, submitted_by: 'u1' })];
    const revisions = [{ id: 'r1', brief_id: 'b1' } as BriefRevisionRecord];
    render(<BriefRepositoryView {...baseProps({ briefs, briefRevisions: revisions, onEnsureBriefThreadLoaded })} />);
    expect(screen.getByText('v3')).toBeInTheDocument();
    expect(screen.getByText(/Sara Agent/)).toBeInTheDocument();
    expect(screen.queryByTestId('mock-brief-fields')).not.toBeInTheDocument();

    fireEvent.click(screen.getByText(/SEO Brief/));
    expect(onEnsureBriefThreadLoaded).toHaveBeenCalledWith('b1');
    expect(screen.getByTestId('mock-brief-fields')).toHaveTextContent('Rank #1');
    expect(screen.getByTestId('mock-brief-history')).toHaveTextContent('1 revisions');

    fireEvent.click(screen.getByText(/SEO Brief/)); // collapse again
    expect(screen.queryByTestId('mock-brief-fields')).not.toBeInTheDocument();
  });

  it('falls back to the raw submitted_by id when the user is not found', () => {
    render(<BriefRepositoryView {...baseProps({ briefs: [brief({ submitted_by: 'ghost' })], users: [] })} />);
    expect(screen.getByText(/ghost/)).toBeInTheDocument();
  });

  it('only passes the expanded brief\'s own revisions to BriefEditHistory, filtered by brief_id', () => {
    const briefs = [brief({ id: 'b1' })];
    const revisions = [
      { id: 'r1', brief_id: 'b1' } as BriefRevisionRecord,
      { id: 'r2', brief_id: 'other-brief' } as BriefRevisionRecord,
    ];
    render(<BriefRepositoryView {...baseProps({ briefs, briefRevisions: revisions })} />);
    fireEvent.click(screen.getByText(/SEO Brief/));
    expect(screen.getByTestId('mock-brief-history')).toHaveTextContent('1 revisions');
  });
});
