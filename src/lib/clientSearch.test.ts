import { describe, expect, it } from 'vitest';
import { matchesClientQuery } from './clientSearch';
import { ClientRecord } from '../types/database';

function client(overrides: Partial<ClientRecord> = {}): ClientRecord {
  return {
    id: 'c1',
    name: 'Acme Corp',
    client_contact_name: 'Jane Doe',
    phone_number: '+201234567890',
    ...overrides,
  } as ClientRecord;
}

describe('matchesClientQuery', () => {
  it('matches an empty query against everything', () => {
    expect(matchesClientQuery(client(), '')).toBe(true);
    expect(matchesClientQuery(client(), '   ')).toBe(true);
  });

  it('matches a partial, case-insensitive hit on the client name', () => {
    expect(matchesClientQuery(client({ name: 'Acme Corp' }), 'acme')).toBe(true);
    expect(matchesClientQuery(client({ name: 'Acme Corp' }), 'CORP')).toBe(true);
  });

  it('matches a partial hit on the contact person\'s name', () => {
    expect(matchesClientQuery(client({ client_contact_name: 'Jane Doe' }), 'jane')).toBe(true);
  });

  it('matches a partial hit on the phone number', () => {
    expect(matchesClientQuery(client({ phone_number: '+201234567890' }), '1234567')).toBe(true);
  });

  it('returns false when nothing matches', () => {
    expect(matchesClientQuery(client(), 'nonexistent')).toBe(false);
  });

  it('never throws when contact name or phone number is missing', () => {
    expect(matchesClientQuery(client({ client_contact_name: undefined, phone_number: undefined }), 'acme')).toBe(true);
    expect(matchesClientQuery(client({ client_contact_name: undefined, phone_number: undefined }), 'jane')).toBe(false);
  });
});
