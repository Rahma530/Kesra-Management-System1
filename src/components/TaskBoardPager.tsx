import React from 'react';

// Task Board pager (2026-12-22, owner-requested Previous/Next + clickable page numbers, not an
// infinite "load more" button). Pure/presentational — all the actual navigation logic (which pages
// are known, whether a next page exists) lives in lib/taskBoardPagination.ts and
// CrossTeamTaskBoard's own state; this component only renders what it's given and reports clicks.
//
// "Known" pages are only the ones actually visited this session (see taskBoardPagination.ts's own
// comment for why a true "jump to page 40" isn't supported) — knownPageCount is NOT a real total
// page count, just how many pages exist in history so far. hasMore says whether the CURRENT page
// isn't the last one overall (so Next should stay enabled even past the last known page).
export interface TaskBoardPagerProps {
  currentPage: number;
  knownPageCount: number;
  hasMore: boolean;
  loading?: boolean;
  onPrevious: () => void;
  onNext: () => void;
  onGoToPage: (page: number) => void;
}

// Keeps the row of page buttons short even after many pages have been visited: always show page 1
// and the last known page, plus a small window around the current page, with an ellipsis filling
// any gap — the same convention most numbered pagers use (e.g. 1 … 4 5 6 … 20).
function buildPageWindow(currentPage: number, knownPageCount: number): (number | 'ellipsis')[] {
  if (knownPageCount <= 7) {
    return Array.from({ length: knownPageCount }, (_, i) => i + 1);
  }
  const windowStart = Math.max(2, currentPage - 1);
  const windowEnd = Math.min(knownPageCount - 1, currentPage + 1);
  const pages: (number | 'ellipsis')[] = [1];
  if (windowStart > 2) pages.push('ellipsis');
  for (let p = windowStart; p <= windowEnd; p++) pages.push(p);
  if (windowEnd < knownPageCount - 1) pages.push('ellipsis');
  pages.push(knownPageCount);
  return pages;
}

export const TaskBoardPager: React.FC<TaskBoardPagerProps> = ({
  currentPage,
  knownPageCount,
  hasMore,
  loading,
  onPrevious,
  onNext,
  onGoToPage,
}) => {
  const isLastKnownPage = currentPage === knownPageCount;
  const nextDisabled = Boolean(loading) || (isLastKnownPage && !hasMore);
  const previousDisabled = Boolean(loading) || currentPage === 1;

  return (
    <div className="flex items-center gap-1.5 text-sm" role="navigation" aria-label="Task board pages">
      <button
        type="button"
        onClick={onPrevious}
        disabled={previousDisabled}
        className="px-2 py-1 rounded border border-stone-700 text-stone-300 hover:text-white hover:border-stone-500 disabled:opacity-40 disabled:hover:text-stone-300 disabled:hover:border-stone-700"
        aria-label="Previous page"
      >
        ‹ Previous
      </button>

      {buildPageWindow(currentPage, knownPageCount).map((p, i) =>
        p === 'ellipsis' ? (
          <span key={`ellipsis-${i}`} className="px-1 text-stone-500">
            …
          </span>
        ) : (
          <button
            key={p}
            type="button"
            onClick={() => onGoToPage(p)}
            disabled={Boolean(loading)}
            aria-current={p === currentPage ? 'page' : undefined}
            className={
              p === currentPage
                ? 'px-2.5 py-1 rounded bg-indigo-600 text-white font-medium'
                : 'px-2.5 py-1 rounded border border-stone-700 text-stone-300 hover:text-white hover:border-stone-500'
            }
          >
            {p}
          </button>
        )
      )}

      <button
        type="button"
        onClick={onNext}
        disabled={nextDisabled}
        className="px-2 py-1 rounded border border-stone-700 text-stone-300 hover:text-white hover:border-stone-500 disabled:opacity-40 disabled:hover:text-stone-300 disabled:hover:border-stone-700"
        aria-label="Next page"
      >
        Next ›
      </button>
    </div>
  );
};
