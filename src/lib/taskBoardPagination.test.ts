// Unit tests for taskBoardPagination.ts — the pure Next/Previous/known-page navigation state used
// by the Task Board's new pager (2026-12-22). No React, no network: just the state transitions.

import { describe, it, expect } from 'vitest';
import {
  createInitialPaginationState,
  getCurrentCursors,
  getKnownPageCount,
  isOnFirstPage,
  hasAnyColumnMore,
  advanceToNextPage,
  goToPreviousPage,
  goToKnownPage,
  isPageKnown,
  resetPagination,
} from './taskBoardPagination';

describe('createInitialPaginationState', () => {
  it('starts on page 1 with no cursors (first page needs none)', () => {
    const state = createInitialPaginationState();
    expect(state.currentPage).toBe(1);
    expect(getCurrentCursors(state)).toEqual({});
    expect(getKnownPageCount(state)).toBe(1);
    expect(isOnFirstPage(state)).toBe(true);
  });
});

describe('advanceToNextPage', () => {
  it('appends a new history entry and moves to page 2 the first time it advances', () => {
    const state = createInitialPaginationState();
    const next = advanceToNextPage(state, { todo: 90, closed: 5 });

    expect(next.currentPage).toBe(2);
    expect(getKnownPageCount(next)).toBe(2);
    expect(getCurrentCursors(next)).toEqual({ todo: 90, closed: 5 });
    // Page 1's recorded cursors must be untouched.
    expect(next.history[0]).toEqual({});
  });

  it('does not duplicate history when re-advancing into an already-visited page (back then forward again)', () => {
    let state = createInitialPaginationState();
    state = advanceToNextPage(state, { todo: 90 });
    state = advanceToNextPage(state, { todo: 70 });
    expect(getKnownPageCount(state)).toBe(3);

    state = goToPreviousPage(state);
    expect(state.currentPage).toBe(2);

    // Advancing again should reuse the existing page-3 cursor-set, not grow history to 4 entries
    // with possibly-different cursors (which would desync from what was actually fetched before).
    state = advanceToNextPage(state, { todo: 999 }); // deliberately different — must be ignored
    expect(state.currentPage).toBe(3);
    expect(getKnownPageCount(state)).toBe(3);
    expect(getCurrentCursors(state)).toEqual({ todo: 70 });
  });
});

describe('goToPreviousPage', () => {
  it('moves back one page', () => {
    let state = createInitialPaginationState();
    state = advanceToNextPage(state, { todo: 90 });
    state = goToPreviousPage(state);
    expect(state.currentPage).toBe(1);
  });

  it('is a no-op on page 1', () => {
    const state = createInitialPaginationState();
    expect(goToPreviousPage(state)).toEqual(state);
  });
});

describe('goToKnownPage / isPageKnown', () => {
  it('jumps directly to any already-visited page', () => {
    let state = createInitialPaginationState();
    state = advanceToNextPage(state, { todo: 90 });
    state = advanceToNextPage(state, { todo: 70 });
    state = advanceToNextPage(state, { todo: 50 });
    expect(getKnownPageCount(state)).toBe(4);

    const jumped = goToKnownPage(state, 2);
    expect(jumped.currentPage).toBe(2);
    expect(getCurrentCursors(jumped)).toEqual({ todo: 90 });
  });

  it('refuses to jump to a page beyond what has been visited', () => {
    let state = createInitialPaginationState();
    state = advanceToNextPage(state, { todo: 90 });
    expect(isPageKnown(state, 5)).toBe(false);
    expect(goToKnownPage(state, 5)).toEqual(state); // unchanged
  });

  it('refuses to jump to page 0 or negative page numbers', () => {
    const state = createInitialPaginationState();
    expect(isPageKnown(state, 0)).toBe(false);
    expect(goToKnownPage(state, 0)).toEqual(state);
  });
});

describe('hasAnyColumnMore', () => {
  it('is true when at least one column still has more rows', () => {
    expect(
      hasAnyColumnMore({
        todo: { hasMore: false },
        in_progress: { hasMore: true },
      } as never)
    ).toBe(true);
  });

  it('is false when every column is exhausted', () => {
    expect(
      hasAnyColumnMore({
        todo: { hasMore: false },
        in_progress: { hasMore: false },
      } as never)
    ).toBe(false);
  });

  it('is false for null/undefined (no fetch completed yet)', () => {
    expect(hasAnyColumnMore(null)).toBe(false);
    expect(hasAnyColumnMore(undefined)).toBe(false);
  });
});

describe('resetPagination', () => {
  it('returns a fresh page-1 state, discarding any prior history (filters changed)', () => {
    let state = createInitialPaginationState();
    state = advanceToNextPage(state, { todo: 90 });
    state = advanceToNextPage(state, { todo: 70 });

    const reset = resetPagination();
    expect(reset.currentPage).toBe(1);
    expect(getKnownPageCount(reset)).toBe(1);
  });
});
