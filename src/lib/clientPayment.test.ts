import { describe, it, expect } from 'vitest';
import { actualPaidAtRegistration } from './clientPayment';

describe('actualPaidAtRegistration', () => {
  it('uses due_value - remaining_value when due_value is set, never contract_value/renewal_value', () => {
    expect(
      actualPaidAtRegistration({ due_value: 5000, remaining_value: 2000, contract_value: 1200, renewal_value: 900 })
    ).toBe(3000);
  });

  it('treats a null/0 remaining_value as nothing outstanding (full due_value paid)', () => {
    expect(actualPaidAtRegistration({ due_value: 5000, remaining_value: null, contract_value: 1200, renewal_value: null })).toBe(5000);
    expect(actualPaidAtRegistration({ due_value: 5000, remaining_value: 0, contract_value: 1200, renewal_value: null })).toBe(5000);
  });

  it('never goes negative, even if remaining_value somehow exceeds due_value', () => {
    expect(actualPaidAtRegistration({ due_value: 1000, remaining_value: 1500, contract_value: null, renewal_value: null })).toBe(0);
  });

  it('falls back to contract_value/renewal_value only when due_value is not set at all (legacy rows)', () => {
    // contract_value takes priority over renewal_value in the fallback (matches the pre-existing
    // effectiveRenewalValue convention elsewhere on the AM Renewal page).
    expect(actualPaidAtRegistration({ due_value: null, remaining_value: null, contract_value: 1200, renewal_value: 900 })).toBe(1200);
    expect(actualPaidAtRegistration({ due_value: null, remaining_value: null, contract_value: null, renewal_value: 900 })).toBe(900);
    expect(actualPaidAtRegistration({ due_value: null, remaining_value: null, contract_value: null, renewal_value: null })).toBe(0);
  });
});
