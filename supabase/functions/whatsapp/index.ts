// Autonomous AI agent over WhatsApp Cloud API (Meta).
// Three entry points:
// 1) GET  (Meta webhook verification): echoes hub.challenge when hub.verify_token matches WHATSAPP_VERIFY_TOKEN.
// 2) POST with Bearer JWT (signed-in Painel user):
//    - { status: true } -> reports whether Meta + Groq secrets are configured and returns the user's link.
//    - { test: true }   -> sends a test WhatsApp message to the user's linked number.
// 3) POST from Meta webhook:
//    - Verifies X-Hub-Signature-256 against WHATSAPP_APP_SECRET.
//    - Matches sender phone against whatsapp_links (only authorized users).
//    - Deduplicates by wamid via whatsapp_inbound_log.
//    - Supports text, photos (downloaded -> base64 -> multimodal agent) and voice notes (Groq Whisper).
//    - Executes the exact same autonomous agent engine as the web Painel (assistant/engine.ts + tools.ts),
//      saves both sides to chat_messages (thread_id: 'whatsapp') and replies directly in WhatsApp.
import { createClient } from 'jsr:@supabase/supabase-js@2';
import { cleanKey, exchangeRows, validImageDataUrl, type StoredMessage } from '../assistant/lib.ts';
import { converse } from '../assistant/engine.ts';
import { scoped } from '../assistant/tools.ts';
import {
  isWithinFreeWindow,
  parsePendingActionButton,
  parseWebhookMessages,
  phoneVariants,
  verifyMetaSignature,
  type InboundWhatsAppMessage,
} from './lib.ts';
import {
  bytesToDataUrl,
  downloadWhatsAppMedia,
  markWhatsAppRead,
  sendWhatsAppText,
  transcribeAudioGroq,
  whatsappConfig,
} from './client.ts';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });

  const cfg = whatsappConfig();

  // 1) Meta webhook verification handshake
  if (req.method === 'GET') {
    const u = new URL(req.url);
    const mode = u.searchParams.get('hub.mode');
    const token = u.searchParams.get('hub.verify_token');
    const challenge = u.searchParams.get('hub.challenge');
    if (mode === 'subscribe' && cfg.verifyToken && token === cfg.verifyToken && challenge) {
      return new Response(challenge, { status: 200, headers: { 'Content-Type': 'text/plain' } });
    }
    return new Response('Forbidden', { status: 403 });
  }

  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);

  const url = Deno.env.get('SUPABASE_URL')!;
  const auth = req.headers.get('Authorization') ?? '';

  // 2) Signed-in Painel user actions (status & test)
  if (auth.startsWith('Bearer ') && !req.headers.get('x-hub-signature-256')) {
    const db = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: auth } } });
    const { data: { user } } = await db.auth.getUser(auth.replace(/^Bearer /, ''));
    if (!user) return json({ error: 'unauthorized' }, 401);

    const body = await req.json().catch(() => ({}));
    const { data: links } = await db
      .from('whatsapp_links')
      .select('phone_e164,enabled,proactive_enabled,last_inbound_at,updated_at')
      .eq('user_id', user.id)
      .order('last_inbound_at', { ascending: false, nullsFirst: false });
    const link = links?.[0] ?? null;

    if (body.status === true) {
      return json({
        configured: cfg.configured,
        webhook_ready: Boolean(cfg.verifyToken && cfg.appSecret),
        audio_ready: Boolean(cfg.groqKey),
        link,
        links: links ?? [],
        free_window_open: (links ?? []).some((l) => isWithinFreeWindow(l.last_inbound_at)),
      });
    }

    if (body.test === true) {
      if (!cfg.configured) {
        return json({ sent: false, error: 'Salve WHATSAPP_ACCESS_TOKEN e WHATSAPP_PHONE_NUMBER_ID nos Secrets do Supabase.' }, 503);
      }
      const targetPhone = typeof body.phone_e164 === 'string' && body.phone_e164.trim()
        ? body.phone_e164.trim()
        : link?.phone_e164;
      if (!targetPhone) {
        return json({ sent: false, error: 'Cadastre e salve seu número de WhatsApp primeiro.' }, 400);
      }
      const res = await sendWhatsAppText(
        targetPhone,
        'Olá! Seu *agente autônomo do Painel* está conectado e pronto. Pode mandar tarefas, gastos, fotos de recibos ou áudios por aqui.',
      );
      return json({ sent: res.ok, ...(res.error ? { error: res.error } : {}) }, res.ok ? 200 : 502);
    }

    return json({ error: 'nothing_to_do' }, 400);
  }

  // 3) Meta WhatsApp Cloud API inbound webhook
  const rawBody = await req.text();
  if (!cfg.appSecret) {
    return json({ error: 'missing_app_secret' }, 503);
  }
  const sigOk = await verifyMetaSignature(rawBody, req.headers.get('x-hub-signature-256'), cfg.appSecret);
  if (!sigOk) {
    return json({ error: 'invalid_signature' }, 401);
  }

  let payload: unknown;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return json({ error: 'invalid_json' }, 400);
  }

  const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });

  // Capture asynchronous Meta delivery failures (statuses[].status === 'failed') for diagnostics.
  const entries = (payload as { entry?: { changes?: { value?: { statuses?: unknown[] } }[] }[] })?.entry ?? [];
  for (const entry of entries) {
    for (const ch of entry.changes ?? []) {
      for (const st of (ch.value?.statuses ?? []) as { status?: string; recipient_id?: string; errors?: { code?: number; title?: string; message?: string; error_data?: { details?: string } }[] }[]) {
        if (st.status === 'failed' && st.recipient_id) {
          const e = st.errors?.[0];
          const detail = e ? `${e.code ?? ''}: ${e.title ?? ''} ${e.error_data?.details ?? e.message ?? ''}`.trim() : 'failed';
          const variants = phoneVariants(st.recipient_id);
          if (variants.length) {
            await admin.from('whatsapp_links').update({ last_delivery_error: detail.slice(0, 500) }).in('phone_e164', variants);
          }
        }
      }
    }
  }

  const inbound = parseWebhookMessages(payload);
  if (!inbound.length) return json({ ok: true, processed: 0 });
  const openRouterKey = cleanKey(Deno.env.get('OPENROUTER_API_KEY') ?? '');

  let processed = 0;
  for (const msg of inbound) {
    const handled = await handleInbound(admin, msg, openRouterKey, cfg.groqKey);
    if (handled) processed++;
  }

  // Cleanup old idempotency entries (> 7 days), best effort.
  await admin.from('whatsapp_inbound_log').delete().lt('received_at', new Date(Date.now() - 7 * 86400_000).toISOString());

  return json({ ok: true, processed });
});

async function handleInbound(
  admin: ReturnType<typeof createClient>,
  msg: InboundWhatsAppMessage,
  openRouterKey: string,
  groqKey: string,
): Promise<boolean> {
  const variants = phoneVariants(msg.from);
  if (!variants.length) return false;

  const { data: link } = await admin
    .from('whatsapp_links')
    .select('user_id,phone_e164,enabled')
    .in('phone_e164', variants)
    .eq('enabled', true)
    .maybeSingle();

  if (!link?.user_id) return false; // Unknown or disabled number: ignore silently.

  // Idempotency guard: if Meta retries the webhook, skip duplicate execution.
  const { error: dupError } = await admin
    .from('whatsapp_inbound_log')
    .insert({ wamid: msg.wamid, user_id: link.user_id });
  if (dupError) return false;

  // Reopen the free 24-hour service window for this number and mark message as read.
  await Promise.all([
    admin
      .from('whatsapp_links')
      .update({ last_inbound_at: new Date().toISOString(), updated_at: new Date().toISOString() })
      .eq('phone_e164', link.phone_e164),
    markWhatsAppRead(msg.wamid),
  ]);

  const sendReply = async (text: string) => {
    const first = await sendWhatsAppText(link.phone_e164, text);
    if (!first.ok && msg.from !== link.phone_e164) {
      await sendWhatsAppText(msg.from, text);
    }
  };

  if (!openRouterKey) {
    await sendReply('A chave *OPENROUTER_API_KEY* ainda não foi configurada nos Secrets do Supabase.');
    return true;
  }

  let promptText = msg.text;
  let imageUrl: string | null = null;
  let displayUserMsg = msg.text;

  try {
    if (msg.type === 'interactive') {
      const btn = parsePendingActionButton(msg.buttonId);
      if (btn) {
        const reply = await handlePendingAction(admin, link.user_id, btn.id, btn.decision);
        await sendReply(reply);
        return true;
      }
    }

    if (msg.type === 'unsupported') {
      await sendReply('Por aqui eu processo *texto*, *fotos* (ex.: recibos ou refeições) e *áudios*. Pode mandar nesse formato!');
      return true;
    }

    if (msg.type === 'image' && msg.mediaId) {
      const { bytes, mimeType } = await downloadWhatsAppMedia(msg.mediaId);
      const dataUrl = validImageDataUrl(bytesToDataUrl(bytes, mimeType));
      if (!dataUrl) {
        await sendReply('Não consegui ler esse formato de imagem. Envie como JPG, PNG ou WebP.');
        return true;
      }
      imageUrl = dataUrl;
      promptText = promptText || 'Analise esta imagem e me ajude a registrar os dados relevantes no Painel.';
      displayUserMsg = `${promptText} [foto via WhatsApp]`;
    }

    if (msg.type === 'audio' && msg.mediaId) {
      if (!groqKey) {
        await sendReply('Recebi seu áudio, mas a transcrição ainda não está ativa. Salve *GROQ_API_KEY* (gratuito em console.groq.com) nos Secrets do Supabase ou envie por texto.');
        return true;
      }
      const { bytes, mimeType } = await downloadWhatsAppMedia(msg.mediaId);
      const transcript = await transcribeAudioGroq(bytes, mimeType, groqKey);
      if (!transcript) {
        await sendReply('Não consegui entender o áudio. Pode tentar gravar de novo ou mandar por texto?');
        return true;
      }
      promptText = transcript;
      displayUserMsg = `🎤 ${transcript}`;
    }

    if (!promptText) return true;

    const { data: past } = await scoped(admin, link.user_id)
      .select('chat_messages', 'content,is_user,created_at,metadata')
      .order('created_at', { ascending: false })
      .limit(60);

    const scopedPast = ((past ?? []) as (StoredMessage & { metadata?: { thread_id?: string; kind?: string } | null })[])
      .filter((m) => {
        if (m.metadata?.kind === 'briefing' || m.metadata?.kind === 'automation') return true;
        return (m.metadata?.thread_id || 'default') === 'whatsapp';
      })
      .slice(0, 24);

    const out = await converse(
      admin,
      link.user_id,
      openRouterKey,
      promptText.slice(0, 4000),
      scopedPast,
      imageUrl,
      null,
      'whatsapp',
    );

    const meta: Record<string, unknown> = {
      channel: 'whatsapp',
      thread_id: 'whatsapp',
      thread_title: 'WhatsApp',
      wamid: msg.wamid,
      model: out.model,
      actions: out.actions,
    };
    const rows = exchangeRows(displayUserMsg, out.reply, meta).map((r) => ({ ...r, user_id: link.user_id }));
    await admin.from('chat_messages').insert(rows);

    await sendReply(out.reply);
    return true;
  } catch (e) {
    const errMsg = (e as Error).message || 'Erro inesperado ao processar sua mensagem.';
    await sendReply(`Não consegui concluir agora: ${errMsg.slice(0, 300)}`);
    return true;
  }
}

async function handlePendingAction(
  admin: ReturnType<typeof createClient>,
  uid: string,
  actionId: string,
  decision: 'yes' | 'no',
): Promise<string> {
  const { data: row } = await admin
    .from('whatsapp_pending_actions')
    .select('id,action_type,payload,status,expires_at')
    .eq('id', actionId)
    .eq('user_id', uid)
    .maybeSingle();

  if (!row) return 'Não encontrei essa ação pendente (pode já ter sido removida).';
  if (row.status !== 'pending') return row.status === 'executed' ? 'Essa ação já foi executada antes.' : 'Essa sugestão já foi dispensada.';
  if (Date.parse(row.expires_at) < Date.now()) {
    await admin.from('whatsapp_pending_actions').update({ status: 'dismissed' }).eq('id', actionId).eq('user_id', uid);
    return 'Essa sugestão expirou. Se ainda quiser, é só me pedir por texto!';
  }

  if (decision === 'no') {
    await admin.from('whatsapp_pending_actions').update({ status: 'dismissed' }).eq('id', actionId).eq('user_id', uid);
    return 'Combinado! Deixei como está.';
  }

  const payload = (row.payload ?? {}) as Record<string, unknown>;

  if (row.action_type === 'reschedule_overdue_today') {
    const ids = Array.isArray(payload.task_ids) ? payload.task_ids.filter((x): x is string => typeof x === 'string') : [];
    const targetDate = typeof payload.target_date === 'string' ? payload.target_date : new Date().toISOString().slice(0, 10);
    if (!ids.length) {
      await admin.from('whatsapp_pending_actions').update({ status: 'dismissed' }).eq('id', actionId).eq('user_id', uid);
      return 'Nenhuma tarefa atrasada para mover.';
    }
    const { error } = await admin
      .from('tasks')
      .update({ due_date: `${targetDate}T12:00:00.000Z`, due_all_day: true })
      .eq('user_id', uid)
      .in('id', ids);
    if (error) return `Não consegui reagendar as tarefas: ${error.message}`;
    await admin.from('whatsapp_pending_actions').update({ status: 'executed' }).eq('id', actionId).eq('user_id', uid);
    return `Pronto! Movi *${ids.length} tarefa(s)* atrasadas para hoje (${targetDate.split('-').reverse().join('/')}).`;
  }

  if (row.action_type === 'log_water_300') {
    const ml = typeof payload.ml === 'number' && payload.ml > 0 ? payload.ml : 300;
    const date = typeof payload.date === 'string' ? payload.date : new Date().toISOString().slice(0, 10);
    const { error } = await admin
      .from('water_logs')
      .insert({ user_id: uid, amount_ml: ml, logged_date: date });
    if (error) return `Não consegui registrar a água agora: ${error.message}`;
    await admin.from('whatsapp_pending_actions').update({ status: 'executed' }).eq('id', actionId).eq('user_id', uid);
    return `Anotado! Registrei *+${ml} ml de água* hoje. 💧`;
  }

  return 'Tipo de ação não reconhecido.';
}
