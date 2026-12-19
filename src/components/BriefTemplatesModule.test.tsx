// @vitest-environment jsdom
import { fireEvent, render, screen, within } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { BriefFieldSchemaRow, ServiceType, UserRole } from '../types/database';
import type { BriefFieldSchemaEditor } from './BriefFieldSchemaEditor';
import { BriefTemplatesModule } from './BriefTemplatesModule';

type EditorProps = ComponentProps<typeof BriefFieldSchemaEditor>;
type ModuleProps = ComponentProps<typeof BriefTemplatesModule>;
const { editorProps } = vi.hoisted(() => ({ editorProps: vi.fn<(props: EditorProps) => void>() }));

vi.mock('./BriefFieldSchemaEditor', async (importOriginal) => {
  const original = await importOriginal<typeof import('./BriefFieldSchemaEditor')>();
  return {
    ...original,
    BriefFieldSchemaEditor: (props: EditorProps) => {
      editorProps(props);
      return (
        <div role="dialog" aria-label="Brief question editor">
          <button onClick={props.onClose}>Close editor</button>
        </div>
      );
    },
  };
});

function question(id: string, service: ServiceType, label: string): BriefFieldSchemaRow {
  return { id, service_type: service, key: id, label, type: 'text', required: false, sort_order: 0 };
}

const seoQuestion = question('seo-goal', 'seo', 'Organic traffic goal');
const mediaQuestion = question('media-goal', 'media_buying', 'Ad campaign goal');
const mediaBudget = question('media-budget', 'media_buying', 'Monthly budget');
const socialQuestion = question('social-goal', 'social_media', 'Engagement goal');

function renderTemplates(role: UserRole = 'executive', overrides: Partial<ModuleProps> = {}) {
  const props: ModuleProps = {
    currentUser: { id: 'user-1', name: 'Sara', role, auth_id: 'sara-auth' },
    briefFieldSchemaRows: [seoQuestion, mediaQuestion, mediaBudget, socialQuestion],
    onCreateBriefFieldSchema: vi.fn().mockResolvedValue(undefined),
    onUpdateBriefFieldSchema: vi.fn().mockResolvedValue(undefined),
    onDeleteBriefFieldSchema: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
  return { ...render(<BriefTemplatesModule {...props} />), props };
}

function templateButton(serviceLabel: string) {
  return screen.getByRole('button', { name: (name) => name.startsWith(serviceLabel) });
}

beforeEach(() => {
  editorProps.mockClear();
});

describe('BriefTemplatesModule', () => {
  it('lists six supported templates with service-specific question counts', () => {
    renderTemplates('executive', {
      briefFieldSchemaRows: [
        seoQuestion, mediaQuestion, mediaBudget, socialQuestion,
        question('design', 'graphic_design', 'Design question'),
        question('moderation', 'moderation', 'Moderation question'),
      ],
    });

    expect(screen.getByRole('heading', { name: 'Brief Templates' })).toBeInTheDocument();
    for (const [service, count] of [['SEO', '1 question'], ['Media Buying', '2 questions'],
      ['Social Media', '1 question'], ['واجهة', '0 questions'], ['Creation', '0 questions'], ['Branding', '0 questions']]) {
      expect(within(templateButton(service)).getByText(count)).toBeInTheDocument();
    }
    expect(screen.queryByRole('button', { name: /Graphic Design|Moderation/ })).not.toBeInTheDocument();
  });

  it('defaults to SEO and mounts its editor only when Manage Questions is clicked', () => {
    renderTemplates();

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(editorProps).not.toHaveBeenCalled();
    expect(screen.getByText('You can add, edit, and remove questions for this service.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Manage Questions' }));

    expect(screen.getByRole('dialog', { name: 'Brief question editor' })).toBeInTheDocument();
    expect(editorProps).toHaveBeenLastCalledWith(expect.objectContaining({ serviceType: 'seo', rows: [seoQuestion] }));
  });

  it('opens the selected template with just its questions and the supplied CRUD handlers', () => {
    const { props } = renderTemplates();

    fireEvent.click(templateButton('Media Buying'));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Manage Questions' }));

    expect(editorProps).toHaveBeenLastCalledWith(expect.objectContaining({
      serviceType: 'media_buying',
      rows: [mediaQuestion, mediaBudget],
      onCreate: props.onCreateBriefFieldSchema,
      onUpdate: props.onUpdateBriefFieldSchema,
      onDelete: props.onDeleteBriefFieldSchema,
    }));
  });

  it.each<[UserRole, string, ServiceType]>([
    ['seo_team_lead', 'SEO', 'seo'],
    ['media_buying_team_lead', 'Media Buying', 'media_buying'],
    ['social_media_team_lead', 'Social Media', 'social_media'],
  ])('limits %s management to their own service', (role, template, serviceType) => {
    const { props } = renderTemplates(role);

    fireEvent.click(templateButton(template));
    fireEvent.click(screen.getByRole('button', { name: 'Manage Questions' }));
    expect(editorProps).toHaveBeenLastCalledWith(expect.objectContaining({
      serviceType,
      onCreate: props.onCreateBriefFieldSchema,
      onUpdate: props.onUpdateBriefFieldSchema,
      onDelete: props.onDeleteBriefFieldSchema,
    }));

    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Close editor' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    fireEvent.click(templateButton('Branding'));
    expect(screen.getByText('Your role can view but not edit this service’s questions.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'View Questions' }));
    expect(editorProps).toHaveBeenLastCalledWith(expect.objectContaining({
      serviceType: 'branding',
      rows: [],
      onCreate: undefined,
      onUpdate: undefined,
      onDelete: undefined,
    }));
  });

  it('lets a read-only viewer open a populated template without receiving any write callback', () => {
    renderTemplates('seo_agent');

    expect(screen.queryByRole('button', { name: 'Manage Questions' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'View Questions' }));

    expect(editorProps).toHaveBeenLastCalledWith(expect.objectContaining({
      serviceType: 'seo', rows: [seoQuestion], onCreate: undefined, onUpdate: undefined, onDelete: undefined,
    }));
  });

  it('can open an empty template with no CRUD callbacks configured', () => {
    renderTemplates('executive', {
      briefFieldSchemaRows: [],
      onCreateBriefFieldSchema: undefined,
      onUpdateBriefFieldSchema: undefined,
      onDeleteBriefFieldSchema: undefined,
    });

    expect(within(templateButton('SEO')).getByText('0 questions')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Manage Questions' }));

    expect(editorProps).toHaveBeenLastCalledWith(expect.objectContaining({
      serviceType: 'seo', rows: [], onCreate: undefined, onUpdate: undefined, onDelete: undefined,
    }));
  });
});
