// The assistant. Two ways in:
// - Chat: the signed-in user sends a message (and optional photo); the reply
//   comes back and both sides are saved to chat_messages.
// - Autopilot: AI requests from the Piloto automático wait in automation_runs
//   as 'waiting_ai'. The database calls this function with a shared secret
//   (x-automation-secret) and it answers every waiting request with the
//   service role; or the user presses "Rodar agora" and it answers theirs.
// Every tool query is limited to the owner explicitly (tools.ts), so the
// service role never reaches another user's data. The OpenRouter key is a
// Supabase secret (OPENROUTER_API_KEY) and never reaches the browser.
import { createClient } from 'jsr:@supabase/supabase-js@2';
import { cleanKey, exchangeRows, validImageDataUrl, type StoredMessage } from './lib.ts';
import { converse, getWorkingModel, type Reply, type ScreenCtx } from './engine.ts';
import { scoped, type Db } from './tools.ts';
import { sendProactiveWhatsApp } from '../whatsapp/client.ts';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};
const RUNS_PER_CALL = 3;

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });
  const body = await req.json().catch(() => ({}));
  const url = Deno.env.get('SUPABASE_URL')!;

  const key = cleanKey(Deno.env.get('OPENROUTER_API_KEY') ?? '');
  const missingKey = () => json({ error: 'missing_key', message: 'A chave do OpenRouter ainda não foi salva no Supabase (Edge Functions → Secrets → OPENROUTER_API_KEY).' }, 503);

  // The database, on schedule: every waiting AI request, each as its owner.
  const secret = Deno.env.get('AUTOMATION_SECRET');
  const given = req.headers.get('x-automation-secret');
  if (given !== null) {
    if (!secret || given !== secret) return json({ error: 'unauthorized' }, 401);
    if (!key) return missingKey();
    const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
    return json(await processRuns(admin, key, null));
  }

  // Everyone else signs in.
  const auth = req.headers.get('Authorization') ?? '';
  const db = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: auth } } });
  const { data: { user } } = await db.auth.getUser(auth.replace(/^Bearer /, ''));
  if (!user) return json({ error: 'unauthorized' }, 401);

  if (body.status === true) {
    const { data: s } = await scoped(db, user.id).select('user_settings', 'assistant_model').maybeSingle();
    return json({ configured: !!key, model: getWorkingModel(), preferred_model: s?.assistant_model ?? 'anthropic/claude-sonnet-4' });
  }
  if (!key) return missingKey();

  if (body.process_runs === true) return json(await processRuns(db, key, user.id));

  const imageUrl = validImageDataUrl(body.image);
  const rawMessage = String(body.message ?? '').trim();
  const message = rawMessage || (imageUrl ? 'Analise esta imagem e me ajude a registrar os dados relevantes no Painel.' : '');
  if (!message || message.length > 4000) return json({ error: 'A mensagem precisa ter de 1 a 4000 caracteres.' }, 400);
  const threadId = typeof body.thread_id === 'string' && body.thread_id.trim() ? body.thread_id.trim().slice(0, 64) : undefined;
  const threadTitle = typeof body.thread_title === 'string' && body.thread_title.trim() ? body.thread_title.trim().slice(0, 80) : undefined;
  const screenContext: ScreenCtx = body.context && typeof body.context === 'object'
    ? {
      route: typeof body.context.route === 'string' ? body.context.route.slice(0, 80) : undefined,
      label: typeof body.context.label === 'string' ? body.context.label.slice(0, 80) : undefined,
      hint: typeof body.context.hint === 'string' ? body.context.hint.slice(0, 260) : undefined,
    }
    : null;

  const { data: past } = await scoped(db, user.id).select('chat_messages', 'content,is_user,created_at,metadata').order('created_at', { ascending: false }).limit(60);
  const scopedPast = ((past ?? []) as (StoredMessage & { metadata?: { thread_id?: string; kind?: string } | null })[]).filter((m) => {
    if (!threadId) return true;
    if (m.metadata?.kind === 'briefing' || m.metadata?.kind === 'automation') return false;
    const mid = m.metadata?.thread_id || 'default';
    return mid === threadId;
  }).slice(0, 30);

  let out: Reply;
  try {
    out = await converse(db, user.id, key, message, scopedPast, imageUrl, screenContext);
  } catch (e) {
    return json({ error: 'ai_failed', message: (e as Error).message }, 502);
  }
  const meta: Record<string, unknown> = {
    model: out.model,
    actions: out.actions,
    ...(threadId ? { thread_id: threadId } : {}),
    ...(threadTitle ? { thread_title: threadTitle } : {}),
  };
  const rows = exchangeRows(imageUrl ? `${message} [imagem anexada]` : message, out.reply, meta).map((r) => ({ ...r, user_id: user.id }));
  const { error: saveError } = await db.from('chat_messages').insert(rows);
  return json({ ...out, saved: !saveError, ...(saveError ? { saveError: saveError.message } : {}) });
});

/**
 * Answers waiting AI requests of the autopilot: all users' (uid null, service
 * role) or one user's. Each run is claimed first, so two calls never answer
 * the same one; the answer goes to the chat, to the run's log and (when opted
 * in within the free 24h window) to WhatsApp.
 */
async function processRuns(db: Db, key: string, uid: string | null) {
  let q = db.from('automation_runs').select('id,automation_id,user_id').eq('status', 'waiting_ai').order('ran_at').limit(RUNS_PER_CALL);
  if (uid) q = q.eq('user_id', uid);
  const { data: waiting } = await q;
  const done: { id: string; status: string }[] = [];
  for (const run of (waiting ?? []) as { id: string; automation_id: string; user_id: string }[]) {
    const { data: claimed } = await db.from('automation_runs').update({ status: 'running' }).eq('id', run.id).eq('user_id', run.user_id).eq('status', 'waiting_ai').select('id');
    if (!claimed?.length) continue;
    const { data: a } = await scoped(db, run.user_id).select('automations', 'title,prompt').eq('id', run.automation_id).maybeSingle();
    let status = 'ok';
    let output = '';
    try {
      if (!a?.prompt) throw new Error('A automação não tem pedido.');
      const since = new Date(Date.now() - 18 * 3600_000).toISOString();
      const { data: recentChat } = await scoped(db, run.user_id)
        .select('chat_messages', 'content,is_user,created_at,metadata')
        .gte('created_at', since)
        .order('created_at', { ascending: false })
        .limit(16);
      const pastToday = ((recentChat ?? []) as StoredMessage[]).reverse();
      const out = await converse(db, run.user_id, key, a.prompt, pastToday, null, null, 'whatsapp');
      output = out.reply;
      await scoped(db, run.user_id).insert('chat_messages', {
        content: out.reply, is_user: false,
        metadata: { kind: 'automation', automation_id: run.automation_id, title: a.title, prompt: a.prompt, model: out.model, actions: out.actions },
      });
      await sendProactiveWhatsApp(db, run.user_id, `*${a.title}*\n\n${out.reply}`).catch(() => {});
    } catch (e) {
      status = 'error';
      output = (e as Error).message;
    }
    await db.from('automation_runs').update({ status, output: output.slice(0, 4000) }).eq('id', run.id).eq('user_id', run.user_id);
    done.push({ id: run.id, status });
  }
  return { processed: done };
}
