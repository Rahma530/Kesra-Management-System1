// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { ImportDataModal } from './ImportDataModal';

// New test file: ImportDataModal.tsx (220 lines) — next-largest untested file after
// TeamLeadDashboard.tsx finished. Confirmed standalone (real usages only in App.tsx and
// CapacityManagement.tsx; no test file mocks it). Pure props-driven, no supabase calls.
function setup(overrides: Partial<Parameters<typeof ImportDataModal>[0]> = {}) {
  const onClose = vi.fn();
  const onImport = vi.fn();
  const props = {
    isOpen: true,
    onClose,
    type: 'users' as const,
    onImport,
    ...overrides,
  };
  const view = render(<ImportDataModal {...props} />);
  return { onClose, onImport, ...view };
}

describe('ImportDataModal — visibility and type-specific chrome', () => {
  it('renders nothing when isOpen is false', () => {
    const { container } = setup({ isOpen: false });
    expect(container).toBeEmptyDOMElement();
  });

  it('shows the users title/icon context for type="users"', () => {
    setup({ type: 'users' });
    expect(screen.getByText('إضافة موظفين')).toBeInTheDocument();
    expect(screen.getByText(/الاسم، الإيميل، الدور/)).toBeInTheDocument();
  });

  it('shows the clients title/context for type="clients"', () => {
    setup({ type: 'clients' });
    expect(screen.getByText('إضافة عملاء')).toBeInTheDocument();
    expect(screen.getByText(/اسم الشركة، الإيميل، الباقة/)).toBeInTheDocument();
  });

  it('closes via the X button and via the backdrop click', () => {
    const { onClose, container } = setup();
    fireEvent.click(screen.getAllByRole('button')[0]);
    expect(onClose).toHaveBeenCalledTimes(1);

    const backdrop = container.querySelector('.absolute.inset-0')!;
    fireEvent.click(backdrop);
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});

describe('ImportDataModal — tab switching', () => {
  it('defaults to the CSV tab and switches to Manual on click', () => {
    setup();
    expect(screen.getByPlaceholderText(/أحمد, ahmed@test.com, designer/)).toBeInTheDocument();
    fireEvent.click(screen.getByText('إدخال يدوي'));
    expect(screen.queryByPlaceholderText(/أحمد, ahmed@test.com, designer/)).not.toBeInTheDocument();
    expect(screen.getByText('اسم الموظف')).toBeInTheDocument();
  });
});

describe('ImportDataModal — CSV import', () => {
  it('disables the import button until CSV text is entered', () => {
    setup();
    const importBtn = screen.getByText('استيراد البيانات');
    expect(importBtn).toBeDisabled();
    fireEvent.change(screen.getByPlaceholderText(/أحمد, ahmed@test.com, designer/), {
      target: { value: 'Ahmed, ahmed@test.com, designer' },
    });
    expect(importBtn).toBeEnabled();
  });

  it('parses multi-line CSV for users (name/email/role, with defaults for missing parts)', () => {
    const { onImport, onClose } = setup({ type: 'users' });
    fireEvent.change(screen.getByPlaceholderText(/أحمد, ahmed@test.com, designer/), {
      target: { value: 'Ahmed, ahmed@test.com, copywriter\nNoRoleGuy,noemail@test.com\n' },
    });
    fireEvent.click(screen.getByText('استيراد البيانات'));
    expect(onImport).toHaveBeenCalledWith(
      [
        { name: 'Ahmed', email: 'ahmed@test.com', role: 'copywriter' },
        { name: 'NoRoleGuy', email: 'noemail@test.com', role: 'designer' },
      ],
      'csv'
    );
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('falls back to a default Arabic name when a CSV line has no name part', () => {
    const { onImport } = setup({ type: 'users' });
    fireEvent.change(screen.getByPlaceholderText(/أحمد, ahmed@test.com, designer/), {
      target: { value: ',,' },
    });
    fireEvent.click(screen.getByText('استيراد البيانات'));
    expect(onImport).toHaveBeenCalledWith([{ name: 'موظف جديد', email: '', role: 'designer' }], 'csv');
  });

  it('parses CSV for clients (name/email/packageId, with defaults)', () => {
    const { onImport } = setup({ type: 'clients' });
    fireEvent.change(screen.getByPlaceholderText(/أحمد, ahmed@test.com, designer/), {
      target: { value: 'شركة الأفق, info@ofok.com, premium_social' },
    });
    fireEvent.click(screen.getByText('استيراد البيانات'));
    expect(onImport).toHaveBeenCalledWith(
      [{ name: 'شركة الأفق', email: 'info@ofok.com', packageId: 'premium_social' }],
      'csv'
    );
  });

  it('falls back to a default client name and basic_social package when parts are missing', () => {
    const { onImport } = setup({ type: 'clients' });
    fireEvent.change(screen.getByPlaceholderText(/أحمد, ahmed@test.com, designer/), {
      target: { value: ',,' },
    });
    fireEvent.click(screen.getByText('استيراد البيانات'));
    expect(onImport).toHaveBeenCalledWith([{ name: 'عميل جديد', email: '', packageId: 'basic_social' }], 'csv');
  });

  it('does nothing when the CSV textarea is only whitespace (defensive click)', () => {
    const { onImport, onClose } = setup();
    fireEvent.change(screen.getByPlaceholderText(/أحمد, ahmed@test.com, designer/), { target: { value: '   ' } });
    fireEvent.click(screen.getByText('استيراد البيانات'));
    expect(onImport).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe('ImportDataModal — manual entry', () => {
  function goToManualTab() {
    fireEvent.click(screen.getByText('إدخال يدوي'));
  }

  it('disables the save button until a name is entered, for both types', () => {
    setup({ type: 'users' });
    goToManualTab();
    expect(screen.getByText('حفظ البيانات')).toBeDisabled();
    fireEvent.change(screen.getByPlaceholderText('مثال: كريم المنصور'), { target: { value: 'كريم' } });
    expect(screen.getByText('حفظ البيانات')).toBeEnabled();
  });

  it('submits a manual user record with the chosen role, defaulting role to designer when unset', () => {
    const { onImport, onClose } = setup({ type: 'users' });
    goToManualTab();
    fireEvent.change(screen.getByPlaceholderText('مثال: كريم المنصور'), { target: { value: 'كريم المنصور' } });
    fireEvent.change(screen.getByPlaceholderText('email@example.com'), { target: { value: 'karim@test.com' } });
    fireEvent.submit(document.querySelector('form')!);
    expect(onImport).toHaveBeenCalledWith(
      [{ name: 'كريم المنصور', email: 'karim@test.com', role: 'designer' }],
      'manual'
    );
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('submits a manual user record with an explicitly selected role', () => {
    const { onImport } = setup({ type: 'users' });
    goToManualTab();
    fireEvent.change(screen.getByPlaceholderText('مثال: كريم المنصور'), { target: { value: 'سارة' } });
    fireEvent.change(screen.getByDisplayValue('مصمم (Designer)'), { target: { value: 'am_team_lead' } });
    fireEvent.submit(document.querySelector('form')!);
    expect(onImport).toHaveBeenCalledWith([{ name: 'سارة', email: '', role: 'am_team_lead' }], 'manual');
  });

  it('submits a manual client record with packageId defaulting to basic_social', () => {
    const { onImport } = setup({ type: 'clients' });
    goToManualTab();
    fireEvent.change(screen.getByPlaceholderText('مثال: شركة الأفق'), { target: { value: 'شركة الأفق' } });
    fireEvent.submit(document.querySelector('form')!);
    expect(onImport).toHaveBeenCalledWith(
      [{ name: 'شركة الأفق', email: '', packageId: 'basic_social' }],
      'manual'
    );
  });

  it('submits a manual client record with an explicitly selected package', () => {
    const { onImport } = setup({ type: 'clients' });
    goToManualTab();
    fireEvent.change(screen.getByPlaceholderText('مثال: شركة الأفق'), { target: { value: 'شركة النور' } });
    fireEvent.change(screen.getByDisplayValue('السوشال ميديا الأساسية'), { target: { value: 'seo_growth' } });
    fireEvent.submit(document.querySelector('form')!);
    expect(onImport).toHaveBeenCalledWith([{ name: 'شركة النور', email: '', packageId: 'seo_growth' }], 'manual');
  });

  it('does not submit when the name is only whitespace (defensive submit)', () => {
    const { onImport, onClose } = setup({ type: 'users' });
    goToManualTab();
    fireEvent.change(screen.getByPlaceholderText('مثال: كريم المنصور'), { target: { value: '   ' } });
    fireEvent.submit(document.querySelector('form')!);
    expect(onImport).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });
});
