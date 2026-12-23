// Task Board pagination navigation state (2026-12-22, owner-requested: Previous/Next + clickable
// page numbers, not an infinite "load more" button — see the conversation this was designed in for
// the full reasoning). Pure, framework-agnostic state so it's testable without React and reusable
// regardless of how CrossTeamTaskBoard ends up wiring it in; it owns no network calls itself — the
// caller fetches with fetchTaskBoardColumnsPage (lib/supabase.ts) and feeds the per-column
// nextCursor values back in via advanceToNextPage.
//
// Why this can't be a plain "page number -> OFFSET" pager: fetchTaskBoardColumnsPage uses keyset
// ("seek") pagination per status column (lib/supabase.ts's 2026-12-22 note on fetchTasksFilteredPage
// explains why — `tasks.id` is a random UUID-ish string, OFFSET pagination itself was already
// rejected once for the CPU-cost reason in fetchPaginatedRows's 2026-12-15 comment: the database has
// to walk every skipped row on every page, cost growing with how deep the page is). Keyset only
// ever answers "what comes after THIS row" — it has no way to jump straight to an arbitrary page
// without walking through every page in between.
//
// The compromise this module implements (owner-agreed): remember the cursor-set for every page
// this session has actually visited, in order. Moving to the very next unvisited page (advance) or
// back to any already-visited page (goToPage) is then an O(1) lookup — no walking, no extra query
// cost regardless of how deep the user has paged. Jumping straight to a page NUMBER that hasn't
// been visited yet in this session (e.g. typing "40" when only 5 pages have been loaded so far) is
// deliberately not supported here — the caller should fall back to sequential Next clicks, or a
// future "jump far ahead" feature can be designed separately once real usage patterns are known
// (owner-flagged as likely rare: most navigation is Next/Previous or back to a nearby page).

import type { TaskStatus } from '../types/database';

export type TaskBoardCursors = Partial<Record<TaskStatus, number | null>>;

export interface TaskBoardPaginationState {
  /** history[0] is always {} (no cursors — page 1). history[i] is the cursor-set that produces page i + 1. */
  history: TaskBoardCursors[];
  /** 1-based. Always between 1 and history.length. */
  currentPage: number;
}

export function createInitialPaginationState(): TaskBoardPaginationState {
  return { history: [{}], currentPage: 1 };
}

/** The cursor-set to fetch with for the page currently shown. */
export function getCurrentCursors(state: TaskBoardPaginationState): TaskBoardCursors {
  return state.history[state.currentPage - 1];
}

/** How many pages this session has actually visited so far — NOT a true total-page count. */
export function getKnownPageCount(state: TaskBoardPaginationState): number {
  return state.history.length;
}

export function isOnFirstPage(state: TaskBoardPaginationState): boolean {
  return state.currentPage === 1;
}

/** True once at least one column's last fetch said hasMore — i.e. there IS a next page to advance to. */
export function hasAnyColumnMore<T>(columns: Record<TaskStatus, { hasMore: boolean }> | null | undefined): boolean {
  if (!columns) return false;
  return Object.values(columns).some((col) => col.hasMore);
}

/**
 * Moves forward one page. `nextCursorsFromFetch` is built by the caller from the just-completed
 * fetchTaskBoardColumnsPage result (one nextCursor per column; a column with hasMore=false and
 * nextCursor=null simply carries null forward, which getCurrentCursors/fetchTaskBoardColumnsPage
 * both treat as "first page for that column" — correct, since there's nothing further to seek past).
 * If the next page was already visited before in this session (the user went back and is now
 * re-advancing), reuses the existing history entry instead of duplicating it, so repeated
 * back-and-forth navigation never grows history unnecessarily.
 */
export function advanceToNextPage(
  state: TaskBoardPaginationState,
  nextCursorsFromFetch: TaskBoardCursors
): TaskBoardPaginationState {
  const nextPageIndex = state.currentPage; // 0-based index into history for the page AFTER current
  if (nextPageIndex < state.history.length) {
    // Already visited this page before (user went back, is now going forward again) — just move
    // the pointer; the previously-recorded cursor-set for it stays authoritative.
    return { ...state, currentPage: state.currentPage + 1 };
  }
  return {
    history: [...state.history, nextCursorsFromFetch],
    currentPage: state.currentPage + 1,
  };
}

export function goToPreviousPage(state: TaskBoardPaginationState): TaskBoardPaginationState {
  if (isOnFirstPage(state)) return state;
  return { ...state, currentPage: state.currentPage - 1 };
}

/** Jumps to any page already visited in this session (nearby pages, or back to page 1). Page numbers
 * beyond history.length are not reachable this way — see the module-level comment for why. */
export function goToKnownPage(state: TaskBoardPaginationState, pageNumber: number): TaskBoardPaginationState {
  if (pageNumber < 1 || pageNumber > state.history.length) return state;
  return { ...state, currentPage: pageNumber };
}

/** Whether pageNumber can be reached directly (already visited) without sequential Next clicks. */
export function isPageKnown(state: TaskBoardPaginationState, pageNumber: number): boolean {
  return pageNumber >= 1 && pageNumber <= state.history.length;
}

/** Call when any filter changes — an entirely different result set means the old cursor history
 * (built against the previous filters) is meaningless and must not be reused. */
export function resetPagination(): TaskBoardPaginationState {
  return createInitialPaginationState();
}
