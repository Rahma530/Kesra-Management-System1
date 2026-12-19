// @vitest-environment jsdom
import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BriefFieldDef, BriefRevisionRecord, UserRecord } from '../types/database';
import { BriefEditHistory } from './BriefEditHistory';

const now = Date.parse('2026-12-19T12:00:00Z');
const knownEditor: UserRecord = { id: 'editor-1', name: 'Sara', role: 'executive', auth_id: 'sara-auth' };
const fieldDefs: BriefFieldDef[] = [{ key: 'goal', label: 'Campaign goal', type: 'text' }];
const customFieldDefs: BriefFieldDef[] = [{ key: 'market', label: 'Target market', type: 'text' }];

function revision(version: number, overrides: Partial<BriefRevisionRecord> = {}): BriefRevisionRecord {
  return {
    id: `revision-${version}`,
    brief_id: 'brief-1',
    client_id: 'client-1',
    service_type: 'media_buying',
    version,
    fields: { goal: `Goal from version ${version}`, market: `Market from version ${version}` },
    edited_by: knownEditor.id,
    edited_at: new Date(now).toISOString(),
    ...overrides,
  };
}

function openHistory() {
  fireEvent.click(screen.getByRole('button', { name: /Edit History/ }));
}

function revisionButton(version: number) {
  return screen.getByText(`v${version}`).closest('button')!;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(now);
});

afterEach(() => {
  vi.useRealTimers();
});

describe('BriefEditHistory', () => {
  it('starts collapsed with the revision count and toggles the list', () => {
    render(<BriefEditHistory revisions={[revision(1), revision(2)]} fieldDefs={fieldDefs} />);
    const history = screen.getByRole('button', { name: 'Edit History (2)' });

    expect(screen.queryByText('v1')).not.toBeInTheDocument();
    fireEvent.click(history);
    expect(revisionButton(1)).toBeInTheDocument();
    expect(revisionButton(2)).toBeInTheDocument();
    expect(screen.queryByText('Goal from version 1')).not.toBeInTheDocument();

    fireEvent.click(history);
    expect(screen.queryByText('v1')).not.toBeInTheDocument();
    expect(screen.queryByText('v2')).not.toBeInTheDocument();
  });

  it('shows an empty state when the history is opened without revisions', () => {
    render(<BriefEditHistory revisions={[]} fieldDefs={fieldDefs} />);

    expect(screen.getByRole('button', { name: 'Edit History (0)' })).toBeInTheDocument();
    expect(screen.queryByText('No revisions recorded yet.')).not.toBeInTheDocument();
    openHistory();
    expect(screen.getByText('No revisions recorded yet.')).toBeInTheDocument();
  });

  it('orders revisions by descending version without changing the supplied array', () => {
    const latest = revision(3, { edited_at: '2026-12-17T10:00:00Z' });
    const revisions = [revision(2), revision(1), latest];
    render(<BriefEditHistory revisions={revisions} fieldDefs={fieldDefs} />);

    openHistory();

    expect(screen.getAllByText(/^v\d+$/).map((version) => version.textContent)).toEqual(['v3', 'v2', 'v1']);
    expect(revisions.map(({ version }) => version)).toEqual([2, 1, 3]);
  });

  it('shows the editor name when available and falls back to the editor ID', () => {
    render(<BriefEditHistory
      revisions={[revision(1), revision(2, { edited_by: 'missing-editor' })]}
      fieldDefs={fieldDefs}
      users={[knownEditor]}
    />);

    openHistory();

    expect(within(revisionButton(1)).getByText(knownEditor.name)).toBeInTheDocument();
    expect(within(revisionButton(2)).getByText('missing-editor')).toBeInTheDocument();
  });

  it.each([
    [0, 'just now'],
    [12, '12m ago'],
    [120, '2h ago'],
    [4320, '3d ago'],
  ])('labels a revision edited %i minutes ago as %s', (minutes, label) => {
    const edited_at = new Date(now - minutes * 60_000).toISOString();
    render(<BriefEditHistory revisions={[revision(1, { edited_at })]} fieldDefs={fieldDefs} />);

    openHistory();

    expect(within(revisionButton(1)).getByText(label)).toBeInTheDocument();
  });

  it('shows the expanded revision’s saved answers using the current standard and custom questions', () => {
    render(<BriefEditHistory
      revisions={[revision(1), revision(2)]}
      fieldDefs={fieldDefs}
      customFieldDefs={customFieldDefs}
    />);
    openHistory();

    fireEvent.click(revisionButton(1));

    expect(screen.getByText('Campaign goal')).toBeInTheDocument();
    expect(screen.getByText('Goal from version 1')).toBeInTheDocument();
    expect(screen.getByText('Target market')).toBeInTheDocument();
    expect(screen.getByText('Market from version 1')).toBeInTheDocument();
    expect(screen.queryByText('Goal from version 2')).not.toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  });

  it('replaces the expanded snapshot when another revision is opened', () => {
    render(<BriefEditHistory revisions={[revision(1), revision(2)]} fieldDefs={fieldDefs} />);
    openHistory();
    fireEvent.click(revisionButton(1));
    expect(screen.getByText('Goal from version 1')).toBeInTheDocument();

    fireEvent.click(revisionButton(2));

    expect(screen.getByText('Goal from version 2')).toBeInTheDocument();
    expect(screen.queryByText('Goal from version 1')).not.toBeInTheDocument();
  });

  it('collapses an expanded revision when clicked again without closing the history list', () => {
    render(<BriefEditHistory revisions={[revision(1)]} fieldDefs={fieldDefs} />);
    openHistory();
    fireEvent.click(revisionButton(1));
    expect(screen.getByText('Goal from version 1')).toBeInTheDocument();

    fireEvent.click(revisionButton(1));

    expect(revisionButton(1)).toBeInTheDocument();
    expect(screen.queryByText('Goal from version 1')).not.toBeInTheDocument();
  });
});
