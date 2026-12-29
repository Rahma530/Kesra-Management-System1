// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { render } from '@testing-library/react';
import { linkifyText } from './linkify';

// New test file — linkifyText (owner's 2026-12-29 request: a pasted link anywhere in a free-text
// field, such as a Daily Log entry, task comment, task description, or brief answer, should be
// clickable instead of plain text the AM has to copy and paste into a new tab).

describe('linkifyText', () => {
  it('returns plain text unchanged when it contains no link', () => {
    // Goal: the common case (no URL at all) must not be altered or wrapped oddly.
    const { container } = render(<div>{linkifyText('Just a normal daily log entry, no links here.')}</div>);
    expect(container.textContent).toBe('Just a normal daily log entry, no links here.');
    expect(container.querySelector('a')).toBeNull();
  });

  it('turns a bare https:// URL into a clickable link that opens in a new tab', () => {
    // Goal: the core request — an http(s) link inside text becomes a real <a target="_blank">.
    const { container } = render(<div>{linkifyText('Check the design here: https://drive.google.com/file/d/abc123 thanks')}</div>);
    const link = container.querySelector('a');
    expect(link).not.toBeNull();
    expect(link?.getAttribute('href')).toBe('https://drive.google.com/file/d/abc123');
    expect(link?.getAttribute('target')).toBe('_blank');
    expect(link?.getAttribute('rel')).toBe('noopener noreferrer');
    expect(link?.textContent).toBe('https://drive.google.com/file/d/abc123');
  });

  it('adds https:// to a bare "www." link so it resolves as a real external link', () => {
    // Goal: an AM pasting "www.example.com" (no scheme) still gets a working clickable href,
    // not a broken relative link within the app.
    const { container } = render(<div>{linkifyText('See www.example.com for the brief')}</div>);
    const link = container.querySelector('a');
    expect(link?.getAttribute('href')).toBe('https://www.example.com');
    expect(link?.textContent).toBe('www.example.com');
  });

  it('strips trailing sentence punctuation from the link instead of swallowing it into the href', () => {
    // Goal: "...https://example.com." should link to https://example.com, with the period still
    // shown as plain text right after — otherwise the link would silently 404.
    const { container } = render(<div>{linkifyText('Done, see https://example.com/page.')}</div>);
    const link = container.querySelector('a');
    expect(link?.getAttribute('href')).toBe('https://example.com/page');
    expect(container.textContent).toBe('Done, see https://example.com/page.');
  });

  it('linkifies more than one URL in the same text', () => {
    // Goal: a log entry referencing two links (e.g. before/after screenshots) gets both linked.
    const { container } = render(
      <div>{linkifyText('Before: https://a.com/1 After: https://b.com/2')}</div>
    );
    const links = container.querySelectorAll('a');
    expect(links).toHaveLength(2);
    expect(links[0].getAttribute('href')).toBe('https://a.com/1');
    expect(links[1].getAttribute('href')).toBe('https://b.com/2');
  });

  it('passes through null/empty text unchanged (no crash on missing content)', () => {
    // Goal: every call site passes a possibly-null/undefined field (e.g. an optional description)
    // straight into linkifyText — it must not throw.
    expect(linkifyText(null)).toBeNull();
    expect(linkifyText(undefined)).toBeUndefined();
    expect(linkifyText('')).toBe('');
  });
});
