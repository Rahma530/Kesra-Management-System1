import { describe, expect, it } from 'vitest';
import { PAYMENT_CHANNEL_LABELS, PAYMENT_CHANNEL_OPTIONS } from './paymentChannels';

describe('PAYMENT_CHANNEL_LABELS / PAYMENT_CHANNEL_OPTIONS', () => {
  it('has a human-readable label for every known payment channel', () => {
    expect(PAYMENT_CHANNEL_LABELS).toEqual({
      masry: 'Egyptian Bank Account',
      al_mashreq: 'Al Mashreq Account',
      western_union: 'Western Union',
      saudi_bank: 'Saudi Account',
      mahdy: 'Mahdy',
      tabby: 'Tabby',
      tamara: 'Tamara',
      kesra: 'Kesra',
    });
  });

  it('derives the options list from the labels map, in the same declared order', () => {
    expect(PAYMENT_CHANNEL_OPTIONS).toEqual(Object.keys(PAYMENT_CHANNEL_LABELS));
    expect(PAYMENT_CHANNEL_OPTIONS[0]).toBe('masry');
  });
});
