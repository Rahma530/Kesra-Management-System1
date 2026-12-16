// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { GlobalSearch } from './GlobalSearch';
import type { ClientRecord, TaskRecord, UserRecord } from '../types/database';

// New test: GlobalSearch.tsx had no test despite being a cross-cutting, every-role piece of UI
// (opened via Ctrl+K from anywhere in the app). Covers the open/close keyboard shortcuts, the
// case-insensitive filtering across tasks/clients/users, the 5-result cap per section, and the
// no-results state.

const users: UserRecord[] = [
  { id: 'u1', name: 'Sara Ahmed', role: 'am_agent', auth_id: 'a1' } as UserRecord,
  { id: 'u2', name: 'Omar', role: 'seo_team_lead', auth_id: 'a2' } as UserRecord,
];
const tasks: TaskRecord[] = [
  { id: 't1', title: 'Fix homepage banner', status: 'in_progress' } as TaskRecord,
  { id: 't2', title: 'Write SEO report', status: 'todo' } as TaskRecord,
];
const clients: ClientRecord[] = [{ id: 'c1', name: 'Natural Glow', status: 'active' } as ClientRecord];

function openSearch() {
  render(<GlobalSearch users={users} tasks={tasks} clients={clients} />);
  fireEvent.keyDown(document, { key: 'k', ctrlKey: true });
}

describe('GlobalSearch', () => {
  it('renders nothing until opened', () => {
    render(<GlobalSearch users={users} tasks={tasks} clients={clients} />);
    expect(screen.queryByPlaceholderText('ابحث عن مهام، عملاء، أو موظفين...')).not.toBeInTheDocument();
  });

  it('opens on Ctrl+K and shows the "type to search" prompt with an empty query', () => {
    openSearch();
    expect(screen.getByPlaceholderText('ابحث عن مهام، عملاء، أو موظفين...')).toBeInTheDocument();
    expect(screen.getByText('اكتب للبحث في جميع أقسام النظام')).toBeInTheDocument();
  });

  it('also opens on Cmd+K (metaKey)', () => {
    render(<GlobalSearch users={users} tasks={tasks} clients={clients} />);
    fireEvent.keyDown(document, { key: 'k', metaKey: true });
    expect(screen.getByPlaceholderText('ابحث عن مهام، عملاء، أو موظفين...')).toBeInTheDocument();
  });

  it('closes on Escape', () => {
    openSearch();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByPlaceholderText('ابحث عن مهام، عملاء، أو موظفين...')).not.toBeInTheDocument();
  });

  it('closes when the backdrop or the X button is clicked', () => {
    openSearch();
    fireEvent.click(screen.getByRole('button'));
    expect(screen.queryByPlaceholderText('ابحث عن مهام، عملاء، أو موظفين...')).not.toBeInTheDocument();
  });

  it('filters tasks/clients/users case-insensitively by the typed query', () => {
    openSearch();
    const input = screen.getByPlaceholderText('ابحث عن مهام، عملاء، أو موظفين...');
    fireEvent.change(input, { target: { value: 'NATURAL' } });
    expect(screen.getByText('Natural Glow')).toBeInTheDocument();
    expect(screen.queryByText('Fix homepage banner')).not.toBeInTheDocument();
  });

  it('matches a user by role as well as by name', () => {
    openSearch();
    fireEvent.change(screen.getByPlaceholderText('ابحث عن مهام، عملاء، أو موظفين...'), { target: { value: 'seo_team_lead' } });
    expect(screen.getByText('Omar')).toBeInTheDocument();
    expect(screen.queryByText('Sara Ahmed')).not.toBeInTheDocument();
  });

  it('shows the no-results message, including the typed query, when nothing matches', () => {
    openSearch();
    fireEvent.change(screen.getByPlaceholderText('ابحث عن مهام، عملاء، أو موظفين...'), { target: { value: 'zzz-nope' } });
    expect(screen.getByText('لم يتم العثور على نتائج لـ "zzz-nope"')).toBeInTheDocument();
  });

  it('caps each section at 5 results but still shows the true total count in the heading', () => {
    const manyTasks: TaskRecord[] = Array.from({ length: 8 }, (_, i) => ({ id: `t${i}`, title: `Matching task ${i}`, status: 'todo' }) as TaskRecord);
    render(<GlobalSearch users={[]} tasks={manyTasks} clients={[]} />);
    fireEvent.keyDown(document, { key: 'k', ctrlKey: true });
    fireEvent.change(screen.getByPlaceholderText('ابحث عن مهام، عملاء، أو موظفين...'), { target: { value: 'Matching' } });
    expect(screen.getByText('المهام (8)')).toBeInTheDocument();
    expect(screen.getAllByText(/Matching task/)).toHaveLength(5);
  });

  it('resets the query when closed and reopened', async () => {
    const { rerender } = render(<GlobalSearch users={users} tasks={tasks} clients={clients} />);
    fireEvent.keyDown(document, { key: 'k', ctrlKey: true });
    fireEvent.change(screen.getByPlaceholderText('ابحث عن مهام، عملاء، أو موظفين...'), { target: { value: 'Natural' } });
    fireEvent.keyDown(document, { key: 'Escape' });
    rerender(<GlobalSearch users={users} tasks={tasks} clients={clients} />);
    fireEvent.keyDown(document, { key: 'k', ctrlKey: true });
    await waitFor(() => expect((screen.getByPlaceholderText('ابحث عن مهام، عملاء، أو موظفين...') as HTMLInputElement).value).toBe(''));
  });
});
