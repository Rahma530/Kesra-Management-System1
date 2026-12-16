import fs from 'node:fs';
import { describe, expect, it } from 'vitest';

// Ported from scripts/checkClientCompanyGrouping.ts. The pure-logic half (CLIENT_COMPANY_OPTIONS,
// getClientCompanyLabel) now has a real unit test at src/lib/clientCompany.test.ts; this file keeps
// the remaining static source-text regression checks over the component/migration source for the
// client-company grouping feature (Kesra/Fast Growth/Top Rate).

describe('ClientRegistrationModal — Company is required on new registrations', () => {
  const registrationSrc = fs.readFileSync('src/components/ClientRegistrationModal.tsx', 'utf8');

  it('validates that a company was selected before submit', () => {
    expect(registrationSrc).toContain('if (!company) {');
  });

  it('includes company in the payload passed to onSubmit', () => {
    expect(registrationSrc).toContain('company,\n          industry: industry.trim(),');
  });
});

describe('EditClientModal — Company is editable but not required', () => {
  const editSrc = fs.readFileSync('src/components/EditClientModal.tsx', 'utf8');

  it('does not mark Company as required', () => {
    expect(editSrc).not.toContain('Company <span className="text-red-400">*</span>');
  });

  it('diffs company against the loaded client and includes it in the patch only when changed', () => {
    expect(editSrc).toContain('if ((company || null) !== (client.company || null)) patch.company = company || null;');
  });
});

describe('AMQueue.tsx (Client Portfolio) — company filter', () => {
  const amQueueSrc = fs.readFileSync('src/components/AMQueue.tsx', 'utf8');

  it("declares companyFilter defaulting to 'all', with an explicit Unassigned bucket", () => {
    expect(amQueueSrc).toContain("useState<ClientCompanyId | 'all' | 'unassigned'>('all')");
    expect(amQueueSrc).toContain("{ key: 'unassigned', label: 'Unassigned' }");
  });

  it('requires companyFilter === \'all\' for drag-reorder, same as statusFilter', () => {
    expect(amQueueSrc).toContain("companyFilter === 'all' &&");
  });
});

describe('client-company SQL migrations', () => {
  const columnMigration = fs.readFileSync('supabase/migrations/20270102000000_client_company.sql', 'utf8');
  const rpcMigration = fs.readFileSync('supabase/migrations/20270102100000_update_client_details_add_company.sql', 'utf8');

  it('the column migration does not backfill a guessed value', () => {
    expect(/update\s+public\.clients\s+set\s+company\s*=/i.test(columnMigration)).toBe(false);
  });

  it('the column migration grants SELECT on the new column', () => {
    expect(columnMigration).toContain('grant select (company) on public.clients to authenticated;');
  });

  it('update_client_details() allow-lists, validates, and writes back company', () => {
    expect(rpcMigration).toContain("'company',");
    expect(rpcMigration).toContain("v_company is not null and v_company not in ('kesra', 'fast_growth', 'top_rate')");
    expect(rpcMigration).toContain("company = case when p_patch ? 'company' then v_company else company end,");
  });
});
