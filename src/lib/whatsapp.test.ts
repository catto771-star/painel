import { describe, expect, it } from 'vitest';
import { formatWhatsAppPhone, freeWindowHoursLeft, normalizeWhatsAppPhone } from './whatsapp';

describe('whatsapp frontend helpers', () => {
  it('normalizes international phone numbers to E.164 digits', () => {
    expect(normalizeWhatsAppPhone('+55 (11) 98765-4321')).toBe('5511987654321');
    expect(normalizeWhatsAppPhone('+353 83 123 4567')).toBe('353831234567');
    expect(normalizeWhatsAppPhone('12345')).toBeNull();
    expect(normalizeWhatsAppPhone('1234567890123456')).toBeNull();
  });

  it('formats Brazilian and international numbers cleanly', () => {
    expect(formatWhatsAppPhone('5511987654321')).toBe('+55 11 98765-4321');
    expect(formatWhatsAppPhone('551187654321')).toBe('+55 11 8765-4321');
    expect(formatWhatsAppPhone('353831234567')).toBe('+353831234567');
    expect(formatWhatsAppPhone(null)).toBe('');
  });

  it('calculates remaining hours in the free 24-hour Meta service window', () => {
    const now = Date.parse('2026-11-28T15:00:00Z');
    expect(freeWindowHoursLeft(null, now)).toBe(0);
    expect(freeWindowHoursLeft('2026-11-28T13:00:00Z', now)).toBe(22);
    expect(freeWindowHoursLeft('2026-11-27T14:00:00Z', now)).toBe(0);
  });
});
