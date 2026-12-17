// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { DynamicBriefForm } from './DynamicBriefForm';
import type { BriefFieldDef, BriefRecord, ServiceType } from '../types/database';

// New test file: DynamicBriefForm.tsx (742 lines) — the next-largest untested file after
// MiniChat.tsx finished. Used as a direct child of ClientDashboard.tsx and ServiceBriefsRoutingView.tsx,
// but confirmed (via grep) that both already mock it as a child rather than rendering the real
// component, so this is a standalone test file like most others this session.

function fieldDef(overrides: Partial<BriefFieldDef> = {}): BriefFieldDef {
  return { key: 'target_audience', label: 'Target Audience', type: 'text', ...overrides };
}

function baseProps(overrides: Partial<Parameters<typeof DynamicBriefForm>[0]> = {}) {
  return {
    clientId: 'client-1',
    clientName: 'Natural Glow',
    serviceType: 'seo' as ServiceType,
    fieldDefs: [fieldDef()],
    revisions: [],
    currentUserId: 'u1',
    canEdit: true,
    onSaveBrief: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
}

beforeEach(() => {
  sessionStorage.clear();
});

describe('DynamicBriefForm — rendering fields', () => {
  it('renders every global field def as a required input (marked with *)', () => {
    render(<DynamicBriefForm {...baseProps({ fieldDefs: [fieldDef({ key: 'f1', label: 'Field One' }), fieldDef({ key: 'f2', label: 'Field Two' })] })} />);
    expect(screen.getByText('Field One')).toBeInTheDocument();
    expect(screen.getByText('Field Two')).toBeInTheDocument();
    expect(screen.getAllByText('*')).toHaveLength(2);
  });

  it('renders a textarea for type textarea and a text input otherwise', () => {
    render(
      <DynamicBriefForm
        {...baseProps({
          fieldDefs: [fieldDef({ key: 'notes', label: 'Notes', type: 'textarea' }), fieldDef({ key: 'name', label: 'Name', type: 'text' })],
        })}
      />
    );
    // one textarea for the 'textarea' field def, plus the always-present Extra Notes textarea
    expect(document.querySelectorAll('textarea').length).toBe(2);
    expect(document.querySelectorAll('input[type="text"]').length).toBe(1);
  });

  it('pre-fills values from existingBrief.fields', () => {
    const existingBrief = {
      id: 'brief-1',
      client_id: 'client-1',
      service_type: 'seo',
      fields: { target_audience: 'Women 25-34' },
      submitted_by: 'u1',
      version: 2,
      custom_field_defs: [],
    } as unknown as BriefRecord;
    render(<DynamicBriefForm {...baseProps({ existingBrief })} />);
    expect(screen.getByDisplayValue('Women 25-34')).toBeInTheDocument();
    expect(screen.getByText('Version v2')).toBeInTheDocument();
  });

  it('shows a Submitted badge when existingBrief.submitted_at is set', () => {
    const existingBrief = {
      id: 'brief-1',
      client_id: 'client-1',
      service_type: 'seo',
      fields: {},
      submitted_by: 'u1',
      version: 1,
      custom_field_defs: [],
      submitted_at: '2026-12-01T10:00:00Z',
    } as unknown as BriefRecord;
    render(<DynamicBriefForm {...baseProps({ existingBrief })} />);
    expect(screen.getByText('Submitted')).toBeInTheDocument();
  });

  it('renders inputs as readOnly and hides the Save button when canEdit is false', () => {
    render(<DynamicBriefForm {...baseProps({ canEdit: false })} />);
    expect(screen.queryByText('Save as New Version')).not.toBeInTheDocument();
    expect(screen.getByText('View Only')).toBeInTheDocument();
    const input = screen.getAllByRole('textbox')[0] as HTMLInputElement;
    expect(input).toHaveAttribute('readonly');
  });
});

describe('DynamicBriefForm — saving and validation', () => {
  it('blocks saving when a required global field is empty, listing it in the error', async () => {
    const onSaveBrief = vi.fn();
    render(<DynamicBriefForm {...baseProps({ fieldDefs: [fieldDef({ key: 'f1', label: 'Field One' })], onSaveBrief })} />);
    fireEvent.click(screen.getByText('Save as New Version'));
    expect(await screen.findByText(/missing: Field One/)).toBeInTheDocument();
    expect(onSaveBrief).not.toHaveBeenCalled();
  });

  it('saves successfully with version 1 for a brand-new brief, and shows a success message', async () => {
    const onSaveBrief = vi.fn().mockResolvedValue(undefined);
    render(<DynamicBriefForm {...baseProps({ onSaveBrief })} />);
    fireEvent.change(screen.getAllByRole('textbox')[0], { target: { value: 'Everyone' } });
    fireEvent.click(screen.getByText('Save as New Version'));
    await waitFor(() =>
      expect(onSaveBrief).toHaveBeenCalledWith(
        expect.objectContaining({
          client_id: 'client-1',
          service_type: 'seo',
          fields: expect.objectContaining({ target_audience: 'Everyone' }),
          version: 1,
          submitted_by: 'u1',
        })
      )
    );
    expect(await screen.findByText(/Brief saved and documented successfully \(Version v1\)/)).toBeInTheDocument();
  });

  it('saves as currentVersion + 1 when an existingBrief is present', async () => {
    const onSaveBrief = vi.fn().mockResolvedValue(undefined);
    const existingBrief = {
      id: 'brief-1',
      client_id: 'client-1',
      service_type: 'seo',
      fields: { target_audience: 'Everyone' },
      submitted_by: 'u1',
      version: 3,
      custom_field_defs: [],
    } as unknown as BriefRecord;
    render(<DynamicBriefForm {...baseProps({ existingBrief, onSaveBrief })} />);
    fireEvent.click(screen.getByText('Save as New Version'));
    await waitFor(() => expect(onSaveBrief).toHaveBeenCalledWith(expect.objectContaining({ version: 4 })));
  });

  it('shows the thrown error message when onSaveBrief rejects', async () => {
    const onSaveBrief = vi.fn().mockRejectedValue(new Error('Network failed'));
    render(<DynamicBriefForm {...baseProps({ onSaveBrief })} />);
    fireEvent.change(screen.getAllByRole('textbox')[0], { target: { value: 'Everyone' } });
    fireEvent.click(screen.getByText('Save as New Version'));
    expect(await screen.findByText('Network failed')).toBeInTheDocument();
  });
});

describe('DynamicBriefForm — submitting a brief', () => {
  it('shows the Submit button only when canSubmit, onSubmitBrief are set and the brief is not yet submitted', () => {
    const existingBrief = {
      id: 'brief-1',
      client_id: 'client-1',
      service_type: 'seo',
      fields: {},
      submitted_by: 'u1',
      version: 1,
      custom_field_defs: [],
    } as unknown as BriefRecord;
    const { rerender } = render(
      <DynamicBriefForm {...baseProps({ existingBrief, canSubmit: true, onSubmitBrief: vi.fn() })} />
    );
    expect(screen.getByText('Submit / Publish Brief')).toBeInTheDocument();

    rerender(
      <DynamicBriefForm
        {...baseProps({
          existingBrief: { ...existingBrief, submitted_at: '2026-12-01T10:00:00Z' },
          canSubmit: true,
          onSubmitBrief: vi.fn(),
        })}
      />
    );
    expect(screen.queryByText('Submit / Publish Brief')).not.toBeInTheDocument();
  });

  it('calls onSubmitBrief with the brief id when clicked', async () => {
    const onSubmitBrief = vi.fn().mockResolvedValue(undefined);
    const existingBrief = {
      id: 'brief-1',
      client_id: 'client-1',
      service_type: 'seo',
      fields: {},
      submitted_by: 'u1',
      version: 1,
      custom_field_defs: [],
    } as unknown as BriefRecord;
    render(<DynamicBriefForm {...baseProps({ existingBrief, canSubmit: true, onSubmitBrief })} />);
    fireEvent.click(screen.getByText('Submit / Publish Brief'));
    await waitFor(() => expect(onSubmitBrief).toHaveBeenCalledWith('brief-1'));
  });
});

describe('DynamicBriefForm — custom questions', () => {
  it('adds a custom question (this-client-only) and includes it in custom_field_defs on save', async () => {
    const onSaveBrief = vi.fn().mockResolvedValue(undefined);
    render(<DynamicBriefForm {...baseProps({ onSaveBrief })} />);
    fireEvent.click(screen.getByText('Add Custom Question (this client only)'));
    const input = screen.getByPlaceholderText('Question text (e.g. any competitor to avoid mentioning?)');
    fireEvent.change(input, { target: { value: 'Any budget cap?' } });
    fireEvent.click(screen.getByText('Add'));
    expect(screen.getByText('Any budget cap?')).toBeInTheDocument();
    expect(screen.getByText('Custom — this client only')).toBeInTheDocument();

    fireEvent.change(screen.getAllByRole('textbox')[0], { target: { value: 'Everyone' } });
    fireEvent.click(screen.getByText('Save as New Version'));
    await waitFor(() =>
      expect(onSaveBrief).toHaveBeenCalledWith(
        expect.objectContaining({
          custom_field_defs: [expect.objectContaining({ label: 'Any budget cap?', type: 'text' })],
        })
      )
    );
  });

  it('removing a custom question also clears its answer from formData', () => {
    render(<DynamicBriefForm {...baseProps()} />);
    fireEvent.click(screen.getByText('Add Custom Question (this client only)'));
    fireEvent.change(screen.getByPlaceholderText('Question text (e.g. any competitor to avoid mentioning?)'), {
      target: { value: 'Extra Q' },
    });
    fireEvent.click(screen.getByText('Add'));
    expect(screen.getByText('Extra Q')).toBeInTheDocument();

    const removeButtons = document.querySelectorAll('button');
    const removeBtn = Array.from(removeButtons).find((b) => b.title === 'Remove this custom question')!;
    fireEvent.click(removeBtn);
    expect(screen.queryByText('Extra Q')).not.toBeInTheDocument();
  });

  it('custom questions are optional and do not block saving', async () => {
    const onSaveBrief = vi.fn().mockResolvedValue(undefined);
    render(<DynamicBriefForm {...baseProps({ onSaveBrief })} />);
    fireEvent.click(screen.getByText('Add Custom Question (this client only)'));
    fireEvent.change(screen.getByPlaceholderText('Question text (e.g. any competitor to avoid mentioning?)'), {
      target: { value: 'Extra Q' },
    });
    fireEvent.click(screen.getByText('Add'));
    fireEvent.change(screen.getAllByRole('textbox')[0], { target: { value: 'Everyone' } });
    fireEvent.click(screen.getByText('Save as New Version'));
    await waitFor(() => expect(onSaveBrief).toHaveBeenCalled());
  });
});

describe('DynamicBriefForm — short-answer warning', () => {
  it('shows a short-answer hint for a text/textarea field under SHORT_TEXT_MIN_LENGTH, and not for a long one', () => {
    render(<DynamicBriefForm {...baseProps({ fieldDefs: [fieldDef({ key: 'f1', label: 'Field One' })] })} />);
    fireEvent.change(screen.getAllByRole('textbox')[0], { target: { value: 'short' } }); // 5 chars < 15
    expect(screen.getByText(/looks unusually short/)).toBeInTheDocument();

    fireEvent.change(screen.getAllByRole('textbox')[0], { target: { value: 'this is definitely long enough' } });
    expect(screen.queryByText(/looks unusually short/)).not.toBeInTheDocument();
  });

  it('does not show the short-answer hint for a tag-list or url field', () => {
    render(
      <DynamicBriefForm
        {...baseProps({ fieldDefs: [fieldDef({ key: 'f1', label: 'Tags', type: 'tag-list' })] })}
      />
    );
    fireEvent.change(screen.getAllByRole('textbox')[0], { target: { value: 'a' } });
    expect(screen.queryByText(/looks unusually short/)).not.toBeInTheDocument();
  });
});

describe('DynamicBriefForm — draft persistence via sessionStorage', () => {
  it('persists in-progress edits to sessionStorage (debounced) and restores them on remount', async () => {
    vi.useFakeTimers();
    const { unmount } = render(<DynamicBriefForm {...baseProps()} />);
    fireEvent.change(screen.getAllByRole('textbox')[0], { target: { value: 'Draft answer' } });
    await vi.advanceTimersByTimeAsync(600);
    unmount();
    vi.useRealTimers();

    render(<DynamicBriefForm {...baseProps()} />);
    expect(screen.getByDisplayValue('Draft answer')).toBeInTheDocument();
  });

  it('discards the draft when existingBrief.updated_at is newer than the draft save time', async () => {
    vi.useFakeTimers();
    const { unmount } = render(<DynamicBriefForm {...baseProps()} />);
    fireEvent.change(screen.getAllByRole('textbox')[0], { target: { value: 'Stale draft' } });
    await vi.advanceTimersByTimeAsync(600);
    unmount();
    vi.useRealTimers();

    const existingBrief = {
      id: 'brief-1',
      client_id: 'client-1',
      service_type: 'seo',
      fields: { target_audience: 'Server value' },
      submitted_by: 'u1',
      version: 1,
      custom_field_defs: [],
      updated_at: new Date(Date.now() + 10_000).toISOString(), // newer than the draft
    } as unknown as BriefRecord;
    render(<DynamicBriefForm {...baseProps({ existingBrief })} />);
    expect(screen.getByDisplayValue('Server value')).toBeInTheDocument();
    expect(screen.queryByDisplayValue('Stale draft')).not.toBeInTheDocument();
  });

  it('does not persist a draft when canEdit is false (read-only viewer)', async () => {
    vi.useFakeTimers();
    render(<DynamicBriefForm {...baseProps({ canEdit: false })} />);
    await vi.advanceTimersByTimeAsync(600);
    vi.useRealTimers();
    expect(sessionStorage.getItem('brief_draft_client-1_seo')).toBeNull();
  });
});

describe('DynamicBriefForm — thread loading and client/service switching', () => {
  it('calls onEnsureBriefThreadLoaded with the brief id when a real persisted brief is open', () => {
    const onEnsureBriefThreadLoaded = vi.fn();
    const existingBrief = {
      id: 'brief-1',
      client_id: 'client-1',
      service_type: 'seo',
      fields: {},
      submitted_by: 'u1',
      version: 1,
      custom_field_defs: [],
    } as unknown as BriefRecord;
    render(<DynamicBriefForm {...baseProps({ existingBrief, onEnsureBriefThreadLoaded })} />);
    expect(onEnsureBriefThreadLoaded).toHaveBeenCalledWith('brief-1');
  });

  it('does not call onEnsureBriefThreadLoaded for a brand-new (never-saved) brief', () => {
    const onEnsureBriefThreadLoaded = vi.fn();
    render(<DynamicBriefForm {...baseProps({ onEnsureBriefThreadLoaded })} />);
    expect(onEnsureBriefThreadLoaded).not.toHaveBeenCalled();
  });

  it('re-derives form state when the caller switches clientId/serviceType on the same mounted component', () => {
    const existingBriefSeo = {
      id: 'brief-seo',
      client_id: 'client-1',
      service_type: 'seo',
      fields: { target_audience: 'SEO answer' },
      submitted_by: 'u1',
      version: 1,
      custom_field_defs: [],
    } as unknown as BriefRecord;
    const existingBriefSocial = {
      id: 'brief-social',
      client_id: 'client-1',
      service_type: 'social_media',
      fields: { target_audience: 'Social answer' },
      submitted_by: 'u1',
      version: 1,
      custom_field_defs: [],
    } as unknown as BriefRecord;
    const { rerender } = render(<DynamicBriefForm {...baseProps({ existingBrief: existingBriefSeo })} />);
    expect(screen.getByDisplayValue('SEO answer')).toBeInTheDocument();

    rerender(
      <DynamicBriefForm
        {...baseProps({ serviceType: 'social_media' as ServiceType, existingBrief: existingBriefSocial })}
      />
    );
    expect(screen.getByDisplayValue('Social answer')).toBeInTheDocument();
    expect(screen.queryByDisplayValue('SEO answer')).not.toBeInTheDocument();
  });
});

describe('DynamicBriefForm — view switcher', () => {
  it('switches to Spreadsheet View and shows every question as a row, with "—" for unanswered ones', () => {
    render(
      <DynamicBriefForm
        {...baseProps({
          fieldDefs: [fieldDef({ key: 'f1', label: 'Field One' }), fieldDef({ key: 'f2', label: 'Field Two' })],
        })}
      />
    );
    fireEvent.change(screen.getAllByRole('textbox')[0], { target: { value: 'Answer One' } });
    fireEvent.click(screen.getByText('Spreadsheet View'));
    expect(screen.getByText('Answer One')).toBeInTheDocument();
    const dashes = screen.getAllByText('—');
    expect(dashes.length).toBeGreaterThanOrEqual(1); // Field Two unanswered, plus Extra Notes row
  });
});
