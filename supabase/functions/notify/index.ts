// Browser push. Two ways in:
// - Every 5 minutes the database calls with the shared secret
//   (x-automation-secret) and { scan: true }: for each user with a subscribed
//   device, work out what is due (lib.ts), send it and log its key.
// - A signed-in user sends { test: true }: a test notification to their devices.
// The service role skips row level security, so every query here is limited
// to one user explicitly. The VAPID private key is a Supabase secret.
import { createClient, type SupabaseClient } from 'jsr:@supabase/supabase-js@2';
import { DEFAULT_PREFS, dueNotes, localParts, type Note, type UserData } from './lib.ts';
import { sendPush, type PushSubscription } from './webpush.ts';
import { sendProactiveWhatsApp, sendProactiveWhatsAppButtons } from '../whatsapp/client.ts';
import { evaluateSentinel, type SentinelBudget } from '../whatsapp/sentinel.ts';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};
const SUBJECT = Deno.env.get('VAPID_SUBJECT') ?? 'https://painel-seven-smoky.vercel.app';

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });
  const body = await req.json().catch(() => ({}));
  const url = Deno.env.get('SUPABASE_URL')!;
  const raw = Deno.env.get('VAPID_PRIVATE_JWK');
  if (!raw) return json({ error: 'missing_vapid' }, 503);
  const jwk = JSON.parse(raw) as JsonWebKey;

  const given = req.headers.get('x-automation-secret');
  if (given !== null) {
    const secret = Deno.env.get('AUTOMATION_SECRET');
    if (!secret || given !== secret) return json({ error: 'unauthorized' }, 401);
    const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
    return json(await scan(admin, jwk));
  }

  const auth = req.headers.get('Authorization') ?? '';
  const db = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: auth } } });
  const { data: { user } } = await db.auth.getUser(auth.replace(/^Bearer /, ''));
  if (!user) return json({ error: 'unauthorized' }, 401);
  if (body.test !== true) return json({ error: 'nothing to do' }, 400);
  const note: Note = { key: `test:${Date.now()}`, title: 'Painel', body: 'As notificações estão funcionando neste aparelho.', url: '/configuracoes' };
  return json(await deliver(db, user.id, [note], jwk, false));
});

/** Sends notes to all devices of a user (and proactively to WhatsApp when enabled); drops gone push subscriptions. */
async function deliver(db: SupabaseClient, uid: string, notes: Note[], jwk: JsonWebKey, log: boolean) {
  const { data: subs } = await db.from('push_subscriptions').select('id,endpoint,p256dh,auth').eq('user_id', uid);
  let sent = 0;
  const gone = new Set<string>();
  for (const note of notes) {
    for (const s of (subs ?? []) as (PushSubscription & { id: string })[]) {
      if (gone.has(s.id)) continue;
      const status = await sendPush(s, { title: note.title, body: note.body, url: note.url, tag: note.key }, jwk, SUBJECT).catch(() => 0);
      if (status === 404 || status === 410) gone.add(s.id);
      else if (status >= 200 && status < 300) sent++;
    }
    if (log && !note.key.startsWith('run:')) {
      // Autopilot runs already deliver their full reply from assistant/index.ts.
      const wa = await sendProactiveWhatsApp(db, uid, `*${note.title}*\n${note.body}`).catch(() => ({ sent: false }));
      if (wa.sent) sent++;
    }
    if (log) await db.from('notification_log').upsert({ user_id: uid, key: note.key }, { onConflict: 'user_id,key', ignoreDuplicates: true });
  }
  if (gone.size) await db.from('push_subscriptions').delete().eq('user_id', uid).in('id', [...gone]);
  return { devices: (subs ?? []).length, sent, removed: gone.size };
}

/** For every user with a device or active proactive WhatsApp link: gather, decide, send, log. */
async function scan(db: SupabaseClient, jwk: JsonWebKey) {
  const now = new Date();
  const [{ data: subs }, { data: waLinks }] = await Promise.all([
    db.from('push_subscriptions').select('user_id'),
    db.from('whatsapp_links').select('user_id').eq('enabled', true).eq('proactive_enabled', true),
  ]);
  const waUserSet = new Set((waLinks ?? []).map((w) => w.user_id as string));
  const users = [...new Set([
    ...(subs ?? []).map((s) => s.user_id as string),
    ...waUserSet,
  ])];
  const report: { user: string; notes: number; sent: number; sentinel: number }[] = [];
  for (const uid of users) {
    const data = await gather(db, uid, now);
    const { data: log } = await db.from('notification_log').select('key').eq('user_id', uid).gte('sent_at', new Date(now.getTime() - 3 * 86400_000).toISOString());
    const sentKeys = new Set((log ?? []).map((l) => l.key as string));
    const notes = dueNotes(data, now, sentKeys);
    let sent = 0;
    if (notes.length) {
      const r = await deliver(db, uid, notes, jwk, true);
      sent += r.sent;
    }
    let sentinelSent = 0;
    if (waUserSet.has(uid)) {
      sentinelSent = await runSentinel(db, uid, data.tz, now, sentKeys).catch(() => 0);
    }
    if (notes.length || sentinelSent) {
      report.push({ user: uid.slice(0, 8), notes: notes.length, sent, sentinel: sentinelSent });
    }
  }
  await db.from('notification_log').delete().lt('sent_at', new Date(now.getTime() - 14 * 86400_000).toISOString());
  return { users: users.length, report };
}

/** Evaluates proactive Sentinel triggers for a user and delivers via WhatsApp (with 1-tap buttons when available). */
async function runSentinel(db: SupabaseClient, uid: string, tz: string, now: Date, sentKeys: Set<string>): Promise<number> {
  const parts = localParts(tz, now);
  const today = parts.date;
  const hour = Math.floor(parts.minutes / 60);
  const tomorrow = localParts(tz, new Date(now.getTime() + 86400_000)).date;
  const monthStart = `${today.slice(0, 7)}-01`;

  const [overdueRes, budgetsRes, monthTxRes, billsTomorrowRes, waterRes, nutritionRes] = await Promise.all([
    db.from('tasks').select('id,title').eq('user_id', uid).eq('completed', false).eq('is_archived', false)
      .not('due_date', 'is', null).lt('due_date', `${today}T00:00:00Z`).limit(30),
    db.from('budgets').select('category,amount,currency').eq('user_id', uid),
    db.from('transactions').select('category,amount').eq('user_id', uid).eq('type', 'expense')
      .gte('date', monthStart).lte('date', today).limit(1000),
    db.from('transactions').select('description,amount,currency').eq('user_id', uid).eq('type', 'expense')
      .eq('is_pending', true).eq('date', tomorrow).limit(10),
    db.from('water_logs').select('amount_ml').eq('user_id', uid).eq('logged_date', today),
    db.from('user_settings').select('water_goal_ml,display_currency').eq('user_id', uid).maybeSingle(),
  ]);

  const spentByCat = new Map<string, number>();
  for (const t of (monthTxRes.data ?? []) as { category?: string | null; amount?: number | null }[]) {
    const cat = String(t.category ?? '').trim();
    if (!cat) continue;
    spentByCat.set(cat.toLowerCase(), (spentByCat.get(cat.toLowerCase()) ?? 0) + Number(t.amount ?? 0));
  }
  const defaultCurrency = String(nutritionRes.data?.display_currency ?? 'BRL');
  const budgets: SentinelBudget[] = ((budgetsRes.data ?? []) as { category?: string; amount?: number; currency?: string | null }[])
    .filter((b) => b.category && Number(b.amount ?? 0) > 0)
    .map((b) => ({
      category: String(b.category),
      limit: Number(b.amount),
      spent: spentByCat.get(String(b.category).toLowerCase()) ?? 0,
      currency: b.currency ?? defaultCurrency,
    }));

  const overdueRows = (overdueRes.data ?? []) as { id: string; title: string }[];
  const waterMlToday = ((waterRes.data ?? []) as { amount_ml?: number }[]).reduce((sum, r) => sum + Number(r.amount_ml ?? 0), 0);
  const waterGoalMl = Number(nutritionRes.data?.water_goal_ml ?? 0);

  const alerts = evaluateSentinel({
    today,
    tomorrow,
    hour,
    overdueTaskIds: overdueRows.map((r) => r.id),
    overdueTaskTitles: overdueRows.map((r) => r.title),
    budgets,
    billsTomorrow: ((billsTomorrowRes.data ?? []) as { description?: string; amount?: number; currency?: string | null }[])
      .map((b) => ({ description: String(b.description ?? 'Conta'), amount: Number(b.amount ?? 0), currency: b.currency ?? defaultCurrency })),
    waterMlToday,
    waterGoalMl,
  }, sentKeys);

  let delivered = 0;
  for (const alert of alerts) {
    let ok = false;
    if (alert.action) {
      const { data: pending } = await db
        .from('whatsapp_pending_actions')
        .insert({ user_id: uid, action_type: alert.action.type, payload: alert.action.payload })
        .select('id')
        .maybeSingle();
      if (pending?.id) {
        const res = await sendProactiveWhatsAppButtons(db, uid, alert.body, [
          { id: `act:${pending.id}:yes`, title: alert.action.yesLabel },
          { id: `act:${pending.id}:no`, title: alert.action.noLabel },
        ]);
        ok = res.sent;
      }
    } else {
      const res = await sendProactiveWhatsApp(db, uid, alert.body);
      ok = res.sent;
    }
    if (ok) {
      delivered++;
      await db.from('notification_log').upsert({ user_id: uid, key: alert.key }, { onConflict: 'user_id,key', ignoreDuplicates: true });
    }
  }
  return delivered;
}

async function gather(db: SupabaseClient, uid: string, now: Date): Promise<UserData> {
  const { data: s } = await db.from('user_settings')
    .select('timezone,reminders_advance_minutes,tasks_advance_minutes,habits_digest_time,notify_prefs').eq('user_id', uid).maybeSingle();
  const tz = s?.timezone ?? 'America/Sao_Paulo';
  const today = localParts(tz, now).date;
  const weekday = new Date(`${today}T12:00:00Z`).getUTCDay();
  const ahead = new Date(now.getTime() + 2 * 86400_000).toISOString();
  const [reminders, tasks, habits, done, bills, runs] = await Promise.all([
    db.from('reminders').select('id,title,datetime,completed').eq('user_id', uid).eq('completed', false)
      .gte('datetime', new Date(now.getTime() - 86400_000).toISOString()).lte('datetime', ahead),
    db.from('tasks').select('id,title,due_date,due_all_day,completed,is_archived').eq('user_id', uid).eq('completed', false).eq('is_archived', false)
      .not('due_date', 'is', null).lte('due_date', ahead).limit(500),
    db.from('habits').select('id,name,schedule_days,frequency').eq('user_id', uid).eq('is_archived', false),
    db.from('habit_completions').select('habit_id').eq('user_id', uid).eq('completed_date', today),
    db.from('transactions').select('description,amount').eq('user_id', uid).eq('is_pending', true).eq('type', 'expense').eq('date', today),
    db.from('automation_runs').select('id,status,output,ran_at,automations(title)').eq('user_id', uid).in('status', ['ok', 'error'])
      .gte('ran_at', new Date(now.getTime() - 2 * 3600_000).toISOString()),
  ]);
  const doneIds = new Set((done.data ?? []).map((c) => c.habit_id));
  return {
    tz,
    prefs: { ...DEFAULT_PREFS, ...(s?.notify_prefs ?? {}) },
    reminderAdvance: s?.reminders_advance_minutes ?? [15],
    taskAdvance: s?.tasks_advance_minutes ?? [30],
    digestTime: String(s?.habits_digest_time ?? '08:00').slice(0, 5),
    reminders: reminders.data ?? [],
    tasks: tasks.data ?? [],
    habitsToday: (habits.data ?? [])
      .filter((h) => h.frequency !== 'weekly' && (!h.schedule_days?.length || h.schedule_days.includes(weekday)) && !doneIds.has(h.id))
      .map((h) => h.name),
    bills: (bills.data ?? []).map((b) => ({ description: b.description, amount: Number(b.amount) })),
    runs: (runs.data ?? []).map((r) => ({
      id: r.id, status: r.status, output: r.output ?? '', ran_at: r.ran_at,
      title: (r.automations as unknown as { title?: string } | null)?.title ?? 'automação',
    })),
  };
}
