// Read-only Gmail API v1 client reusing the user's Google OAuth token in google_accounts.
import type { SupabaseClient } from 'jsr:@supabase/supabase-js@2';
import { parseGmailMessage, type GmailSummary } from './lib.ts';

const GMAIL_API = 'https://gmail.googleapis.com/gmail/v1/users/me';

/** Obtains a valid Google OAuth access token for the user (refreshing if expired). */
export async function getGoogleAccessToken(db: SupabaseClient, uid: string): Promise<{ token: string } | { error: string }> {
  const { data: acc } = await db
    .from('google_accounts')
    .select('access_token,refresh_token,expires_at')
    .eq('user_id', uid)
    .maybeSingle();

  if (!acc?.refresh_token) {
    return { error: 'Conta Google ainda não conectada. Conecte em Configurações → Conectores → Google Agenda & Gmail.' };
  }

  const expiresAt = acc.expires_at ? Date.parse(acc.expires_at) : 0;
  if (acc.access_token && expiresAt > Date.now() + 60_000) {
    return { token: acc.access_token };
  }

  const clientId = Deno.env.get('GOOGLE_CLIENT_ID') ?? '';
  const clientSecret = Deno.env.get('GOOGLE_CLIENT_SECRET') ?? '';
  if (!clientId || !clientSecret) {
    return { error: 'Faltam GOOGLE_CLIENT_ID e GOOGLE_CLIENT_SECRET nos secrets do Supabase.' };
  }

  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: acc.refresh_token,
      grant_type: 'refresh_token',
    }),
  });
  const data = await res.json().catch(() => ({})) as { access_token?: string; expires_in?: number; error_description?: string };
  if (!res.ok || !data.access_token) {
    return { error: `Token do Google expirou ou foi revogado (${data.error_description ?? res.status}). Reconecte em Configurações → Conectores.` };
  }

  const nextExp = new Date(Date.now() + (data.expires_in ?? 3500) * 1000).toISOString();
  await db.from('google_accounts').update({ access_token: data.access_token, expires_at: nextExp }).eq('user_id', uid);
  return { token: data.access_token };
}

/** Lists recent Gmail messages matching a Gmail query (read-only). */
export async function listGmailMessages(
  db: SupabaseClient,
  uid: string,
  opts: { query?: string; maxResults?: number; metadataOnly?: boolean } = {},
): Promise<{ messages: GmailSummary[] } | { error: string }> {
  const auth = await getGoogleAccessToken(db, uid);
  if ('error' in auth) return auth;

  const q = new URLSearchParams({
    maxResults: String(Math.min(Math.max(opts.maxResults ?? 6, 1), 15)),
    ...(opts.query ? { q: opts.query } : {}),
  });
  const listRes = await fetch(`${GMAIL_API}/messages?${q}`, {
    headers: { Authorization: `Bearer ${auth.token}` },
  });
  if (listRes.status === 403) {
    return { error: 'Permissão de leitura do Gmail ainda não autorizada. Reconecte a conta Google em Configurações → Conectores e ative a Gmail API no Google Cloud.' };
  }
  if (!listRes.ok) {
    return { error: `Gmail API (${listRes.status})` };
  }
  const listData = await listRes.json().catch(() => ({})) as { messages?: { id: string }[] };
  const ids = (listData.messages ?? []).map((m) => m.id);
  if (!ids.length) return { messages: [] };

  const fmt = opts.metadataOnly
    ? 'format=metadata&metadataHeaders=From&metadataHeaders=Subject&metadataHeaders=Date'
    : 'format=full';

  const fetched = await Promise.all(
    ids.map(async (id) => {
      const r = await fetch(`${GMAIL_API}/messages/${id}?${fmt}`, {
        headers: { Authorization: `Bearer ${auth.token}` },
      });
      if (!r.ok) return null;
      return parseGmailMessage(await r.json().catch(() => null), 1200);
    }),
  );

  return { messages: fetched.filter((x): x is GmailSummary => x !== null) };
}

/** Reads the full text body of a single Gmail message by ID (read-only, bounded to 3500 chars). */
export async function getGmailMessageDetail(
  db: SupabaseClient,
  uid: string,
  messageId: string,
): Promise<{ message: GmailSummary } | { error: string }> {
  const auth = await getGoogleAccessToken(db, uid);
  if ('error' in auth) return auth;

  const res = await fetch(`${GMAIL_API}/messages/${encodeURIComponent(messageId)}?format=full`, {
    headers: { Authorization: `Bearer ${auth.token}` },
  });
  if (res.status === 403) {
    return { error: 'Permissão de leitura do Gmail ainda não autorizada. Reconecte a conta Google em Configurações → Conectores.' };
  }
  if (!res.ok) return { error: `Não foi possível ler o e-mail (${res.status}).` };
  const parsed = parseGmailMessage(await res.json().catch(() => null), 3500);
  if (!parsed) return { error: 'E-mail não encontrado.' };
  return { message: parsed };
}
