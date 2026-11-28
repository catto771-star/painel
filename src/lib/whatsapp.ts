// Pure helpers for WhatsApp phone linking and 24-hour Meta service window UI state.

export const WHATSAPP_FREE_WINDOW_MS = (24 * 60 - 5) * 60 * 1000;

export interface WhatsAppLinkRow {
  phone_e164: string;
  enabled: boolean;
  proactive_enabled: boolean;
  last_inbound_at: string | null;
}

/** Strips spaces, +, dashes and parentheses; returns 8–15 digits or null if invalid. */
export function normalizeWhatsAppPhone(raw: string): string | null {
  const digits = raw.replace(/\D/g, '');
  if (digits.length < 8 || digits.length > 15) return null;
  return digits;
}

/** Formats E.164 digits for display (e.g. +55 11 99999-9999 or +353 83 123 4567). */
export function formatWhatsAppPhone(phoneE164: string | null | undefined): string {
  if (!phoneE164) return '';
  const d = phoneE164.replace(/\D/g, '');
  if (!d) return '';
  if (d.startsWith('55') && d.length === 13) {
    return `+55 ${d.slice(2, 4)} ${d.slice(4, 9)}-${d.slice(9)}`;
  }
  if (d.startsWith('55') && d.length === 12) {
    return `+55 ${d.slice(2, 4)} ${d.slice(4, 8)}-${d.slice(8)}`;
  }
  return `+${d}`;
}

/** Returns remaining hours in Meta's free 24-hour service window (0 if expired or never messaged). */
export function freeWindowHoursLeft(lastInboundAt: string | null | undefined, nowMs = Date.now()): number {
  if (!lastInboundAt) return 0;
  const ts = Date.parse(lastInboundAt);
  if (!Number.isFinite(ts)) return 0;
  const remaining = WHATSAPP_FREE_WINDOW_MS - (nowMs - ts);
  if (remaining <= 0) return 0;
  return Math.ceil(remaining / 3_600_000);
}
