// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AIAssistantWidget } from './AIAssistantWidget';

function renderWidget() {
  const openWindow = vi.spyOn(window, 'open').mockReturnValue(window);
  render(<AIAssistantWidget />);
  const launcher = screen.getByRole('button', { name: 'المساعد الذكي (AI Assistant)' });
  const services = screen.getByRole('button', { name: 'افتح ChatGPT' }).parentElement!;
  return { widget: launcher.parentElement!, services, openWindow };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('AIAssistantWidget', () => {
  it('starts with the services hidden and keeps the launcher right-to-left', () => {
    const { widget, services, openWindow } = renderWidget();

    expect(widget).toHaveAttribute('dir', 'rtl');
    expect(services).toHaveClass('opacity-0', 'pointer-events-none');
    expect(openWindow).not.toHaveBeenCalled();
  });

  it('reveals the shortcuts on hover and hides them when the pointer leaves', () => {
    const { widget, services, openWindow } = renderWidget();

    fireEvent.mouseEnter(widget);
    expect(services).toHaveClass('opacity-100');
    expect(services).not.toHaveClass('pointer-events-none');

    fireEvent.mouseLeave(widget);
    expect(services).toHaveClass('opacity-0', 'pointer-events-none');
    expect(openWindow).not.toHaveBeenCalled();
  });

  it.each([
    { title: 'افتح ChatGPT', url: 'https://chatgpt.com', screenWidth: 1920, screenHeight: 1080, top: 190, left: 560 },
    { title: 'افتح Claude', url: 'https://claude.ai', screenWidth: 1366, screenHeight: 768, top: 34, left: 283 },
  ])('opens $url in a centered popup and collapses the shortcuts', ({ title, url, screenWidth, screenHeight, top, left }) => {
    const { widget, services, openWindow } = renderWidget();
    vi.spyOn(window.screen, 'width', 'get').mockReturnValue(screenWidth);
    vi.spyOn(window.screen, 'height', 'get').mockReturnValue(screenHeight);

    fireEvent.mouseEnter(widget);
    fireEvent.click(screen.getByRole('button', { name: title }));

    expect(openWindow).toHaveBeenCalledExactlyOnceWith(
      url,
      'AIAssistant',
      `width=800,height=700,top=${top},left=${left},toolbar=no,menubar=no,scrollbars=yes,resizable=yes`,
    );
    expect(services).toHaveClass('opacity-0', 'pointer-events-none');
  });
});
