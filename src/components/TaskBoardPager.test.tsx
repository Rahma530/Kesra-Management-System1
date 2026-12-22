// @vitest-environment jsdom
import type { ComponentProps } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { TaskBoardPager } from './TaskBoardPager';

function baseProps(overrides: Partial<ComponentProps<typeof TaskBoardPager>> = {}) {
  return {
    currentPage: 1,
    knownPageCount: 1,
    hasMore: false,
    onPrevious: vi.fn(),
    onNext: vi.fn(),
    onGoToPage: vi.fn(),
    ...overrides,
  };
}

describe('TaskBoardPager', () => {
  it('disables Previous on page 1 and Next when there is nothing more to load', () => {
    render(<TaskBoardPager {...baseProps()} />);
    expect(screen.getByLabelText('Previous page')).toBeDisabled();
    expect(screen.getByLabelText('Next page')).toBeDisabled();
  });

  it('enables Next when hasMore is true even on the last known page', () => {
    render(<TaskBoardPager {...baseProps({ currentPage: 1, knownPageCount: 1, hasMore: true })} />);
    expect(screen.getByLabelText('Next page')).not.toBeDisabled();
  });

  it('calls onNext/onPrevious when those buttons are clicked', () => {
    const onNext = vi.fn();
    const onPrevious = vi.fn();
    render(
      <TaskBoardPager {...baseProps({ currentPage: 2, knownPageCount: 3, hasMore: true, onNext, onPrevious })} />
    );
    fireEvent.click(screen.getByLabelText('Next page'));
    fireEvent.click(screen.getByLabelText('Previous page'));
    expect(onNext).toHaveBeenCalledTimes(1);
    expect(onPrevious).toHaveBeenCalledTimes(1);
  });

  it('renders every page number when few pages are known, and marks the current one', () => {
    render(<TaskBoardPager {...baseProps({ currentPage: 2, knownPageCount: 4, hasMore: false })} />);
    [1, 2, 3, 4].forEach((p) => expect(screen.getByText(String(p))).toBeInTheDocument());
    expect(screen.getByText('2')).toHaveAttribute('aria-current', 'page');
    expect(screen.queryByText('…')).not.toBeInTheDocument();
  });

  it('calls onGoToPage with the clicked page number', () => {
    const onGoToPage = vi.fn();
    render(<TaskBoardPager {...baseProps({ currentPage: 1, knownPageCount: 3, onGoToPage })} />);
    fireEvent.click(screen.getByText('3'));
    expect(onGoToPage).toHaveBeenCalledWith(3);
  });

  it('truncates with ellipses once many pages are known, always keeping first and last visible', () => {
    render(<TaskBoardPager {...baseProps({ currentPage: 10, knownPageCount: 20, hasMore: true })} />);
    expect(screen.getByText('1')).toBeInTheDocument();
    expect(screen.getByText('20')).toBeInTheDocument();
    expect(screen.getByText('10')).toHaveAttribute('aria-current', 'page');
    expect(screen.getAllByText('…').length).toBeGreaterThan(0);
    // Far-away pages like 15 must not be rendered as a button.
    expect(screen.queryByText('15')).not.toBeInTheDocument();
  });

  it('disables every navigation control while loading', () => {
    render(<TaskBoardPager {...baseProps({ currentPage: 2, knownPageCount: 3, hasMore: true, loading: true })} />);
    expect(screen.getByLabelText('Previous page')).toBeDisabled();
    expect(screen.getByLabelText('Next page')).toBeDisabled();
    expect(screen.getByText('3')).toBeDisabled();
  });
});
