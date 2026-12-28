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

  // Owner's 2026-12-28 request: a real, stored actual_payment field, manually editable (same
  // convention as due_value/remaining_value) — always wins once an AM has set it, even over a
  // due_value - remaining_value pair that would derive to something different (the AM is
  // correcting the record for a reason the derivation can't know about).
  it('prefers actual_payment over the due_value - remaining_value derivation whenever it is set', () => {
    expect(
      actualPaidAtRegistration({ actual_payment: 2500, due_value: 5000, remaining_value: 2000, contract_value: null, renewal_value: null })
    ).toBe(2500);
  });

  it('never goes negative for actual_payment either, and ignores it when null/undefined', () => {
    expect(
      actualPaidAtRegistration({ actual_payment: -100, due_value: 5000, remaining_value: 2000, contract_value: null, renewal_value: null })
    ).toBe(0);
    expect(
      actualPaidAtRegistration({ actual_payment: null, due_value: 5000, remaining_value: 2000, contract_value: null, renewal_value: null })
    ).toBe(3000);
  });
});
