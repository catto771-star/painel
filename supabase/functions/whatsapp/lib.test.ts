import { describe, expect, it } from 'vitest';
import {
  formatForWhatsApp,
  isWithinFreeWindow,
  normalizePhone,
  parseWebhookMessages,
  phoneVariants,
  splitWhatsAppText,
  verifyMetaSignature,
} from './lib';

async function sign(body: string, secret: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(body));
  return 'sha256=' + [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

describe('whatsapp edge function lib', () => {
  it('normalizes phone numbers and generates Brazilian 9th-digit variants', () => {
    expect(normalizePhone('+55 (11) 99876-5432')).toBe('5511998765432');
    expect(normalizePhone('abc')).toBeNull();
    expect(phoneVariants('5511998765432')).toEqual(['5511998765432', '551198765432']);
    expect(phoneVariants('551198765432')).toEqual(['551198765432', '5511998765432']);
    expect(phoneVariants('353831234567')).toEqual(['353831234567']);
  });

  it('verifies valid Meta HMAC-SHA256 webhook signatures and rejects tampered payloads', async () => {
    const body = JSON.stringify({ object: 'whatsapp_business_account' });
    const secret = 'super-secret-meta-key';
    const validHeader = await sign(body, secret);
    expect(await verifyMetaSignature(body, validHeader, secret)).toBe(true);
    expect(await verifyMetaSignature(body + ' ', validHeader, secret)).toBe(false);
    expect(await verifyMetaSignature(body, 'sha256=deadbeef', secret)).toBe(false);
    expect(await verifyMetaSignature(body, null, secret)).toBe(false);
  });

  it('parses text, image, audio and unsupported messages while ignoring status callbacks', () => {
    const payload = {
      entry: [
        {
          changes: [
            {
              value: {
                statuses: [{ id: 'wamid.status1', status: 'delivered' }],
                messages: [
                  { id: 'wamid.1', from: '5511999998888', timestamp: '1700000001', type: 'text', text: { body: 'Gastei 18 euros no almoço' } },
                  { id: 'wamid.2', from: '5511999998888', timestamp: '1700000002', type: 'image', image: { id: 'media-img-1', caption: 'Nota do mercado', mime_type: 'image/jpeg' } },
                  { id: 'wamid.3', from: '5511999998888', timestamp: '1700000003', type: 'audio', audio: { id: 'media-aud-1', mime_type: 'audio/ogg; codecs=opus' } },
                  { id: 'wamid.4', from: '5511999998888', timestamp: '1700000004', type: 'sticker', sticker: { id: 'stk-1' } },
                ],
              },
            },
          ],
        },
      ],
    };
    const parsed = parseWebhookMessages(payload);
    expect(parsed).toHaveLength(4);
    expect(parsed[0]).toMatchObject({ wamid: 'wamid.1', type: 'text', text: 'Gastei 18 euros no almoço' });
    expect(parsed[1]).toMatchObject({ wamid: 'wamid.2', type: 'image', text: 'Nota do mercado', mediaId: 'media-img-1' });
    expect(parsed[2]).toMatchObject({ wamid: 'wamid.3', type: 'audio', mediaId: 'media-aud-1' });
    expect(parsed[3]).toMatchObject({ wamid: 'wamid.4', type: 'unsupported' });
  });

  it('converts Markdown into clean WhatsApp formatting and splits long messages', () => {
    const md = '## Resumo\n\nVocê gastou **€ 18,00** em [Almoço](https://example.com).\n\n\n- Item 1';
    expect(formatForWhatsApp(md)).toBe('*Resumo*\n\nVocê gastou *€ 18,00* em Almoço (https://example.com).\n\n- Item 1');

    const long = Array.from({ length: 120 }, (_, i) => `Linha ${i + 1} com texto de exemplo.`).join('\n');
    const parts = splitWhatsAppText(long, 500);
    expect(parts.length).toBeGreaterThan(2);
    for (const part of parts) expect(part.length).toBeLessThanOrEqual(500);
  });

  it('checks the free 24-hour Meta service window accurately', () => {
    const now = Date.parse('2026-11-28T12:00:00Z');
    expect(isWithinFreeWindow('2026-11-28T11:30:00Z', now)).toBe(true);
    expect(isWithinFreeWindow('2026-11-27T12:06:00Z', now)).toBe(true);
    expect(isWithinFreeWindow('2026-11-27T12:00:00Z', now)).toBe(false);
    expect(isWithinFreeWindow(null, now)).toBe(false);
  });

  it('parses interactive button replies and pending action button ids', () => {
    const payload = {
      entry: [{
        changes: [{
          value: {
            messages: [{
              id: 'wamid.btn1',
              from: '353894359782',
              timestamp: '1700000010',
              type: 'interactive',
              interactive: {
                type: 'button_reply',
                button_reply: { id: 'act:11111111-2222-3333-4444-555555555555:yes', title: 'Mover para hoje' },
              },
            }],
          },
        }],
      }],
    };
    const parsed = parseWebhookMessages(payload);
    expect(parsed).toHaveLength(1);
    expect(parsed[0]).toMatchObject({
      type: 'interactive',
      text: 'Mover para hoje',
      buttonId: 'act:11111111-2222-3333-4444-555555555555:yes',
    });
  });
});
