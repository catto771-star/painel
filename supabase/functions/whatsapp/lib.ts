// Pure helpers for the WhatsApp Cloud API (Meta) integration.
// Zero runtime dependencies on Deno/Supabase so every rule is unit-tested in Vitest.

export const FREE_WINDOW_MS = (24 * 60 - 5) * 60 * 1000; // 23h55m safety margin inside Meta's 24h free service window

export type InboundKind = 'text' | 'image' | 'audio' | 'interactive' | 'unsupported';

export interface InboundWhatsAppMessage {
  wamid: string;
  from: string;
  timestamp: string;
  type: InboundKind;
  text: string;
  buttonId?: string;
  mediaId?: string;
  mimeType?: string;
}

/** Parses a 1-tap approval button id of the form `act:<uuid>:yes` or `act:<uuid>:no`. */
export function parsePendingActionButton(buttonId: string | undefined): { id: string; decision: 'yes' | 'no' } | null {
  if (!buttonId) return null;
  const m = /^act:([0-9a-f-]{36}):(yes|no)$/i.exec(buttonId.trim());
  if (!m) return null;
  return { id: m[1].toLowerCase(), decision: m[2].toLowerCase() as 'yes' | 'no' };
}

/** Strips formatting and validates an E.164 phone number (digits only, 8 to 15 digits). */
export function normalizePhone(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const digits = String(raw).replace(/\D/g, '');
  if (digits.length < 8 || digits.length > 15) return null;
  return digits;
}

/**
 * Returns equivalent phone variants for lookup.
 * Meta Cloud API frequently strips or keeps the Brazilian 9th mobile digit
 * (55 + 2-digit DDD + 8 or 9 digits), so we match both forms automatically.
 */
export function phoneVariants(phoneE164: string): string[] {
  const clean = normalizePhone(phoneE164);
  if (!clean) return [];
  const out = [clean];
  if (clean.startsWith('55')) {
    if (clean.length === 13 && clean[4] === '9') {
      // 55 + DD + 9XXXXXXXX -> also match 55 + DD + XXXXXXXX
      out.push(clean.slice(0, 4) + clean.slice(5));
    } else if (clean.length === 12) {
      // 55 + DD + XXXXXXXX -> also match 55 + DD + 9XXXXXXXX
      out.push(clean.slice(0, 4) + '9' + clean.slice(4));
    }
  }
  return out;
}

/** Formats E.164 digits for display in the UI (e.g. +55 11 99999-9999 or +353 83 123 4567). */
export function formatPhoneDisplay(phoneE164: string | null | undefined): string {
  const clean = normalizePhone(phoneE164);
  if (!clean) return '';
  return `+${clean}`;
}

/** Returns true if the user sent a message within Meta's free 24-hour service window. */
export function isWithinFreeWindow(lastInboundAt: string | null | undefined, nowMs = Date.now()): boolean {
  if (!lastInboundAt) return false;
  const ts = Date.parse(lastInboundAt);
  if (!Number.isFinite(ts)) return false;
  const diff = nowMs - ts;
  return diff >= 0 && diff <= FREE_WINDOW_MS;
}

/** Constant-time string comparison to avoid timing leaks on HMAC signatures. */
function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** Verifies Meta's `X-Hub-Signature-256: sha256=<hex>` header using Web Crypto HMAC-SHA256. */
export async function verifyMetaSignature(
  rawBody: string,
  signatureHeader: string | null,
  appSecret: string,
): Promise<boolean> {
  if (!signatureHeader || !appSecret) return false;
  const match = /^sha256=([0-9a-f]{64})$/i.exec(signatureHeader.trim());
  if (!match) return false;
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(appSecret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(rawBody));
  const expected = [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, '0')).join('');
  return timingSafeEqual(expected, match[1].toLowerCase());
}

/** Extracts actionable inbound messages from a Meta WhatsApp Cloud API webhook payload. */
export function parseWebhookMessages(payload: unknown): InboundWhatsAppMessage[] {
  if (!payload || typeof payload !== 'object') return [];
  const entries = (payload as { entry?: unknown[] }).entry;
  if (!Array.isArray(entries)) return [];
  const out: InboundWhatsAppMessage[] = [];
  for (const entry of entries) {
    const changes = (entry as { changes?: unknown[] })?.changes;
    if (!Array.isArray(changes)) continue;
    for (const change of changes) {
      const value = (change as { value?: { messages?: unknown[] } })?.value;
      const messages = value?.messages;
      if (!Array.isArray(messages)) continue;
      for (const raw of messages) {
        if (!raw || typeof raw !== 'object') continue;
        const m = raw as Record<string, unknown>;
        const wamid = typeof m.id === 'string' ? m.id.trim() : '';
        const from = normalizePhone(typeof m.from === 'string' ? m.from : '');
        if (!wamid || !from) continue;
        const timestamp = typeof m.timestamp === 'string' ? m.timestamp : String(Math.floor(Date.now() / 1000));
        const rawType = typeof m.type === 'string' ? m.type : '';

        if (rawType === 'text') {
          const body = (m.text as { body?: unknown } | undefined)?.body;
          const text = typeof body === 'string' ? body.trim() : '';
          if (text) out.push({ wamid, from, timestamp, type: 'text', text });
        } else if (rawType === 'image') {
          const img = m.image as { id?: unknown; caption?: unknown; mime_type?: unknown } | undefined;
          const mediaId = typeof img?.id === 'string' ? img.id : undefined;
          const caption = typeof img?.caption === 'string' ? img.caption.trim() : '';
          const mimeType = typeof img?.mime_type === 'string' ? img.mime_type : 'image/jpeg';
          if (mediaId) out.push({ wamid, from, timestamp, type: 'image', text: caption, mediaId, mimeType });
        } else if (rawType === 'audio') {
          const aud = m.audio as { id?: unknown; mime_type?: unknown } | undefined;
          const mediaId = typeof aud?.id === 'string' ? aud.id : undefined;
          const mimeType = typeof aud?.mime_type === 'string' ? aud.mime_type : 'audio/ogg';
          if (mediaId) out.push({ wamid, from, timestamp, type: 'audio', text: '', mediaId, mimeType });
        } else if (rawType === 'interactive') {
          const inter = m.interactive as {
            button_reply?: { id?: unknown; title?: unknown };
            list_reply?: { id?: unknown; title?: unknown };
          } | undefined;
          const reply = inter?.button_reply ?? inter?.list_reply;
          const buttonId = typeof reply?.id === 'string' ? reply.id.trim() : undefined;
          const title = typeof reply?.title === 'string' ? reply.title.trim() : '';
          if (buttonId || title) {
            out.push({ wamid, from, timestamp, type: 'interactive', text: title || buttonId || '', buttonId });
          }
        } else {
          out.push({ wamid, from, timestamp, type: 'unsupported', text: '' });
        }
      }
    }
  }
  return out;
}

/** Converts standard Markdown into clean WhatsApp formatting (*bold*, no headings/tables bloat). */
export function formatForWhatsApp(markdown: string): string {
  return markdown
    .replace(/\r\n/g, '\n')
    // Markdown headings -> WhatsApp bold line
    .replace(/^#{1,6}\s+(.+)$/gm, '*$1*')
    // **bold** or __bold__ -> *bold*
    .replace(/\*\*(.+?)\*\*/g, '*$1*')
    .replace(/__(.+?)__/g, '*$1*')
    // [label](https://...) -> label (https://...)
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)]+)\)/g, '$1 ($2)')
    // Collapse 3+ consecutive newlines into 2
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Splits long responses into chunks <= maxLen (Meta limit is 4096 chars), preferring paragraph/line breaks. */
export function splitWhatsAppText(text: string, maxLen = 3800): string[] {
  const clean = text.trim();
  if (!clean) return [];
  if (clean.length <= maxLen) return [clean];
  const chunks: string[] = [];
  let rest = clean;
  while (rest.length > maxLen) {
    let cut = rest.lastIndexOf('\n\n', maxLen);
    if (cut < maxLen * 0.4) cut = rest.lastIndexOf('\n', maxLen);
    if (cut < maxLen * 0.4) cut = rest.lastIndexOf(' ', maxLen);
    if (cut <= 0) cut = maxLen;
    chunks.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) chunks.push(rest);
  return chunks;
}
