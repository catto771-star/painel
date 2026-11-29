// Meta WhatsApp Cloud API client + Groq Whisper audio transcription + proactive delivery helper.
import type { SupabaseClient } from 'jsr:@supabase/supabase-js@2';
import { formatForWhatsApp, isWithinFreeWindow, splitWhatsAppText } from './lib.ts';

const MAX_MEDIA_BYTES = 4 * 1024 * 1024; // 4 MB safety limit for Edge Functions

export function whatsappConfig() {
  const token = (Deno.env.get('WHATSAPP_ACCESS_TOKEN') ?? '').trim();
  const phoneNumberId = (Deno.env.get('WHATSAPP_PHONE_NUMBER_ID') ?? '').trim();
  const version = (Deno.env.get('WHATSAPP_API_VERSION') ?? 'v21.0').trim();
  const verifyToken = (Deno.env.get('WHATSAPP_VERIFY_TOKEN') ?? '').trim();
  const appSecret = (Deno.env.get('WHATSAPP_APP_SECRET') ?? '').trim();
  const groqKey = (Deno.env.get('GROQ_API_KEY') ?? '').trim();
  return {
    token,
    phoneNumberId,
    version,
    verifyToken,
    appSecret,
    groqKey,
    configured: Boolean(token && phoneNumberId),
  };
}

/** Sends a WhatsApp text message (automatically formatted and split if > 3800 chars). */
export async function sendWhatsAppText(to: string, body: string): Promise<{ ok: boolean; error?: string }> {
  const cfg = whatsappConfig();
  if (!cfg.configured) return { ok: false, error: 'WhatsApp não configurado no Supabase.' };
  const chunks = splitWhatsAppText(formatForWhatsApp(body));
  if (!chunks.length) return { ok: false, error: 'Mensagem vazia.' };

  const endpoint = `https://graph.facebook.com/${cfg.version}/${cfg.phoneNumberId}/messages`;
  for (const chunk of chunks) {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${cfg.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to,
        type: 'text',
        text: { preview_url: false, body: chunk },
      }),
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => `HTTP ${res.status}`);
      return { ok: false, error: `Meta API (${res.status}): ${detail.slice(0, 300)}` };
    }
  }
  return { ok: true };
}

/** Marks an inbound message as read (blue ticks) so the user knows the agent is processing it. */
export async function markWhatsAppRead(wamid: string): Promise<void> {
  const cfg = whatsappConfig();
  if (!cfg.configured) return;
  await fetch(`https://graph.facebook.com/${cfg.version}/${cfg.phoneNumberId}/messages`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${cfg.token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      messaging_product: 'whatsapp',
      status: 'read',
      message_id: wamid,
    }),
  }).catch(() => {});
}

/** Downloads media bytes (photo or voice note) from Meta Graph API. */
export async function downloadWhatsAppMedia(mediaId: string): Promise<{ bytes: Uint8Array; mimeType: string }> {
  const cfg = whatsappConfig();
  if (!cfg.configured) throw new Error('WhatsApp não configurado.');
  const metaRes = await fetch(`https://graph.facebook.com/${cfg.version}/${mediaId}`, {
    headers: { Authorization: `Bearer ${cfg.token}` },
  });
  if (!metaRes.ok) throw new Error(`Não foi possível consultar a mídia (${metaRes.status}).`);
  const meta = await metaRes.json() as { url?: string; mime_type?: string; file_size?: number };
  if (!meta.url) throw new Error('URL de mídia ausente na resposta da Meta.');
  if (meta.file_size && meta.file_size > MAX_MEDIA_BYTES) {
    throw new Error('Arquivo muito grande (limite de 4 MB).');
  }
  const fileRes = await fetch(meta.url, {
    headers: { Authorization: `Bearer ${cfg.token}` },
  });
  if (!fileRes.ok) throw new Error(`Falha ao baixar mídia (${fileRes.status}).`);
  const buf = new Uint8Array(await fileRes.arrayBuffer());
  if (buf.byteLength > MAX_MEDIA_BYTES) throw new Error('Arquivo muito grande (limite de 4 MB).');
  return { bytes: buf, mimeType: meta.mime_type ?? fileRes.headers.get('content-type') ?? 'application/octet-stream' };
}

/** Encodes image bytes as a data URL compatible with assistant/engine.ts. */
export function bytesToDataUrl(bytes: Uint8Array, mimeType: string): string {
  const cleanMime = mimeType.split(';')[0].trim().toLowerCase();
  let binary = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    binary += String.fromCharCode(...bytes.subarray(i, i + step));
  }
  return `data:${cleanMime};base64,${btoa(binary)}`;
}

/** Transcribes a WhatsApp voice note using Groq's free Whisper API (whisper-large-v3-turbo). */
export async function transcribeAudioGroq(bytes: Uint8Array, mimeType: string, groqKey: string): Promise<string> {
  const cleanMime = mimeType.split(';')[0].trim().toLowerCase() || 'audio/ogg';
  const ext = cleanMime.includes('mp4') ? 'm4a' : cleanMime.includes('mpeg') ? 'mp3' : 'ogg';
  const form = new FormData();
  form.append('file', new Blob([bytes], { type: cleanMime }), `voice.${ext}`);
  form.append('model', 'whisper-large-v3-turbo');
  form.append('language', 'pt');
  form.append('response_format', 'json');
  const res = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${groqKey}` },
    body: form,
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => `HTTP ${res.status}`);
    throw new Error(`Groq Whisper (${res.status}): ${detail.slice(0, 200)}`);
  }
  const data = await res.json() as { text?: string };
  return String(data.text ?? '').trim();
}

/**
 * Proactive WhatsApp delivery for briefings, automations and due alerts.
 * Only sends when the user opted in AND is inside Meta's free 24-hour service window
 * (so proactive messages stay zero-cost by default). Never throws.
 */
export async function sendProactiveWhatsApp(
  db: SupabaseClient,
  uid: string,
  text: string,
): Promise<{ sent: boolean; reason?: string }> {
  const cfg = whatsappConfig();
  if (!cfg.configured) return { sent: false, reason: 'not_configured' };
  const { data: links } = await db
    .from('whatsapp_links')
    .select('phone_e164,enabled,proactive_enabled,last_inbound_at')
    .eq('user_id', uid)
    .eq('enabled', true)
    .eq('proactive_enabled', true)
    .order('last_inbound_at', { ascending: false, nullsFirst: false })
    .limit(5);
  const active = (links ?? []).find((l) => isWithinFreeWindow(l.last_inbound_at));
  if (!links?.length) return { sent: false, reason: 'disabled' };
  if (!active) return { sent: false, reason: 'outside_24h_window' };
  const res = await sendWhatsAppText(active.phone_e164, text);
  return res.ok ? { sent: true } : { sent: false, reason: res.error };
}

export interface WhatsAppReplyButton {
  id: string;
  title: string;
}

/** Sends an interactive WhatsApp message with up to 3 native 1-tap reply buttons (Meta Cloud API). */
export async function sendWhatsAppButtons(
  to: string,
  body: string,
  buttons: WhatsAppReplyButton[],
): Promise<{ ok: boolean; error?: string }> {
  const cfg = whatsappConfig();
  if (!cfg.configured) return { ok: false, error: 'WhatsApp não configurado no Supabase.' };
  const cleanBody = formatForWhatsApp(body).slice(0, 1024);
  const safeButtons = buttons.slice(0, 3).map((b) => ({
    type: 'reply',
    reply: { id: b.id.slice(0, 256), title: b.title.trim().slice(0, 20) },
  }));
  if (!cleanBody || !safeButtons.length) return sendWhatsAppText(to, body);

  const endpoint = `https://graph.facebook.com/${cfg.version}/${cfg.phoneNumberId}/messages`;
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${cfg.token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to,
      type: 'interactive',
      interactive: {
        type: 'button',
        body: { text: cleanBody },
        action: { buttons: safeButtons },
      },
    }),
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => `HTTP ${res.status}`);
    return { ok: false, error: `Meta API (${res.status}): ${detail.slice(0, 300)}` };
  }
  return { ok: true };
}

/** Proactive WhatsApp delivery with 1-tap interactive buttons (respects opt-in + free 24h window). */
export async function sendProactiveWhatsAppButtons(
  db: SupabaseClient,
  uid: string,
  body: string,
  buttons: WhatsAppReplyButton[],
): Promise<{ sent: boolean; reason?: string }> {
  const cfg = whatsappConfig();
  if (!cfg.configured) return { sent: false, reason: 'not_configured' };
  const { data: links } = await db
    .from('whatsapp_links')
    .select('phone_e164,enabled,proactive_enabled,last_inbound_at')
    .eq('user_id', uid)
    .eq('enabled', true)
    .eq('proactive_enabled', true)
    .order('last_inbound_at', { ascending: false, nullsFirst: false })
    .limit(5);
  const active = (links ?? []).find((l) => isWithinFreeWindow(l.last_inbound_at));
  if (!links?.length) return { sent: false, reason: 'disabled' };
  if (!active) return { sent: false, reason: 'outside_24h_window' };
  const res = await sendWhatsAppButtons(active.phone_e164, body, buttons);
  return res.ok ? { sent: true } : { sent: false, reason: res.error };
}
