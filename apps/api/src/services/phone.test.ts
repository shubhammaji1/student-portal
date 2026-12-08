import { afterEach,describe,expect,it } from 'vitest';
import { normalizePhoneNumber } from './phone.js';

describe('phone normalization',()=>{
  afterEach(()=>{delete process.env.PHONE_DEFAULT_COUNTRY});
  it('normalizes international and institution-region phone input to E.164',()=>{
    process.env.PHONE_DEFAULT_COUNTRY='IN';
    expect(normalizePhoneNumber('98765 43210')).toBe('+919876543210');
    expect(normalizePhoneNumber('+1 (415) 555-0101')).toBe('+14155550101');
  });
  it('defaults to Indian local numbers and rejects invalid numbers',()=>{
    expect(normalizePhoneNumber('98765 43210')).toBe('+919876543210');
    expect(normalizePhoneNumber('9065844478')).toBe('+919065844478');
    expect(normalizePhoneNumber('not a phone')).toBeNull();
  });
  it('accepts a calling code such as +91 as the configured default country',()=>{
    process.env.PHONE_DEFAULT_COUNTRY='+91';
    expect(normalizePhoneNumber('9065844478')).toBe('+919065844478');
  });
});
