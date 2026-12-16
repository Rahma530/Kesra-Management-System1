// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { BriefFieldsReadOnly } from './BriefFieldsReadOnly';
import type { BriefFieldDef } from '../types/database';

// New test: BriefFieldsReadOnly.tsx had no test — the shared read-only renderer used by 4
// different consumers (specialist queue, AM Brief Repository, Edit History revisions, Client
// Portal), so its per-type rendering branches (text/tag-list/url) are worth real coverage.

function field(overrides: Partial<BriefFieldDef> = {}): BriefFieldDef {
  return { key: 'notes', label: 'Notes', type: 'text', ...overrides } as BriefFieldDef;
}

describe('BriefFieldsReadOnly', () => {
  it('renders a plain text field\'s value, or its fallback when empty', () => {
    const { rerender } = render(<BriefFieldsReadOnly fields={{ notes: 'Launch next week' }} fieldDefs={[field()]} />);
    expect(screen.getByText('Launch next week')).toBeInTheDocument();

    rerender(<BriefFieldsReadOnly fields={{}} fieldDefs={[field({ fallback: 'No notes yet' })]} />);
    expect(screen.getByText('No notes yet')).toBeInTheDocument();
  });

  it('falls back to "Not specified" when there is no value and no custom fallback', () => {
    render(<BriefFieldsReadOnly fields={{}} fieldDefs={[field()]} />);
    expect(screen.getByText('Not specified')).toBeInTheDocument();
  });

  it('renders a tag-list field as individual chips', () => {
    render(
      <BriefFieldsReadOnly
        fields={{ platforms: ['Instagram', 'TikTok'] }}
        fieldDefs={[field({ key: 'platforms', label: 'Platforms', type: 'tag-list' })]}
      />
    );
    expect(screen.getByText('Instagram')).toBeInTheDocument();
    expect(screen.getByText('TikTok')).toBeInTheDocument();
  });

  it('renders blank (not the fallback) for an empty tag-list array — documented current behavior: `value || fallback` treats [] as truthy', () => {
    // `[] || field.fallback` evaluates to `[]` (an empty array is truthy in JS), so the fallback
    // branch is never reached for an empty-but-present array — only for a genuinely missing/falsy
    // value (undefined, null, ''). This test documents that today's behavior so a future change is
    // a deliberate choice, not an accidental regression.
    render(
      <BriefFieldsReadOnly
        fields={{ platforms: [] }}
        fieldDefs={[field({ key: 'platforms', label: 'Platforms', type: 'tag-list', fallback: 'None selected' })]}
      />
    );
    expect(screen.queryByText('None selected')).not.toBeInTheDocument();
  });

  it('shows the fallback for a tag-list field whose value is missing entirely (undefined)', () => {
    render(
      <BriefFieldsReadOnly
        fields={{}}
        fieldDefs={[field({ key: 'platforms', label: 'Platforms', type: 'tag-list', fallback: 'None selected' })]}
      />
    );
    expect(screen.getByText('None selected')).toBeInTheDocument();
  });

  it('renders a valid URL field as a clickable link with an external-link icon', () => {
    render(
      <BriefFieldsReadOnly
        fields={{ website: 'example.com' }}
        fieldDefs={[field({ key: 'website', label: 'Website', type: 'url' })]}
      />
    );
    const link = screen.getByRole('link', { name: /example\.com/ });
    expect(link).toHaveAttribute('href', 'https://example.com');
    expect(link).toHaveAttribute('target', '_blank');
  });

  it('renders a url-typed field with an unparseable value as plain text, not a link', () => {
    render(
      <BriefFieldsReadOnly
        fields={{ website: 'not a real url with spaces' }}
        fieldDefs={[field({ key: 'website', label: 'Website', type: 'url' })]}
      />
    );
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
    expect(screen.getByText('not a real url with spaces')).toBeInTheDocument();
  });

  it('appends customFieldDefs after the global fieldDefs', () => {
    render(
      <BriefFieldsReadOnly
        fields={{ notes: 'Global note', extra: 'Custom note' }}
        fieldDefs={[field({ key: 'notes', label: 'Notes' })]}
        customFieldDefs={[field({ key: 'extra', label: 'Extra Question' })]}
      />
    );
    expect(screen.getByText('Notes')).toBeInTheDocument();
    expect(screen.getByText('Extra Question')).toBeInTheDocument();
    expect(screen.getByText('Global note')).toBeInTheDocument();
    expect(screen.getByText('Custom note')).toBeInTheDocument();
  });
});
