// Pure Gmail parsing, priority classification, and WhatsApp alert formatting.
// Zero Deno/Supabase dependencies so every rule is unit-tested in Vitest.

export interface GmailSummary {
  id: string;
  threadId: string;
  from: string;
  subject: string;
  date: string;
  snippet: string;
  unread: boolean;
  bodyText: string;
}

export type EmailCategory = 'visto_trabalho' | 'financas' | 'estudos' | 'pendencia' | 'normal';

export interface EmailClassification {
  important: boolean;
  category: EmailCategory;
  reason: string;
}

const VISA_WORK_RE = /\b(ds\s*lodge|dslodge|visto|visa|work\s*permit|employment\s*permit|deti|irp|gnib|immigration|burgh\s*quay|revenue\.ie|payslip|holerite|bank\s*of\s*ireland|contract|contrato|sponsor)/i;
const FINANCE_RE = /\b(revolut|wise|klarna|autopay|invoice|fatura|electricity|electric\s*ireland|bord\s*gais|energia|rent|aluguel|payment\s*(failed|due|declined)|pagamento\s*(recusado|pendente|vencido)|overdue|vencimento|cobran[cç]a|boleto|insufficient\s*funds|saldo\s*insuficiente)/i;
const STUDY_RE = /\b(ned\s*college|ebac|attendance|frequ[eê]ncia|exam|prova|certificado|certificate|aula|class\s*schedule)/i;
const ACTION_RE = /\b(action\s*required|a[cç][aã]o\s*necess[aá]ria|urgent|urgente|deadline|prazo|verify\s*your|confirme\s*seu|an\s*post|dpd|dhl|ups|fedex|entrega\s*hoje|out\s*for\s*delivery|appointment|agendamento)/i;
const NOISE_RE = /\b(newsletter|promo[cç][aã]o|desconto|black\s*friday|cyber\s*monday|sale\s*ends|off\s*today|digest|weekly\s*roundup|marketing|oferta\s*exclusiva)/i;

function decodeBase64Url(data: string): string {
  try {
    const b64 = data.replace(/-/g, '+').replace(/_/g, '/');
    const pad = b64.length % 4 === 0 ? '' : '='.repeat(4 - (b64.length % 4));
    const bin = atob(b64 + pad);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  } catch {
    return '';
  }
}

function stripHtml(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|tr|h[1-6])>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

interface RawPart {
  mimeType?: string;
  body?: { data?: string };
  parts?: RawPart[];
}

function extractBodyText(payload: RawPart | undefined): string {
  if (!payload) return '';
  if (payload.mimeType === 'text/plain' && payload.body?.data) {
    return decodeBase64Url(payload.body.data).trim();
  }
  if (Array.isArray(payload.parts)) {
    for (const p of payload.parts) {
      if (p.mimeType === 'text/plain' && p.body?.data) {
        const txt = decodeBase64Url(p.body.data).trim();
        if (txt) return txt;
      }
    }
    for (const p of payload.parts) {
      const nested = extractBodyText(p);
      if (nested) return nested;
    }
  }
  if (payload.mimeType === 'text/html' && payload.body?.data) {
    return stripHtml(decodeBase64Url(payload.body.data));
  }
  if (payload.body?.data) {
    return stripHtml(decodeBase64Url(payload.body.data));
  }
  return '';
}

/** Parses a Gmail API v1 message resource into a clean, bounded summary. */
export function parseGmailMessage(raw: unknown, maxBodyChars = 2500): GmailSummary | null {
  if (!raw || typeof raw !== 'object') return null;
  const m = raw as {
    id?: string;
    threadId?: string;
    snippet?: string;
    labelIds?: string[];
    payload?: RawPart & { headers?: { name?: string; value?: string }[] };
  };
  if (!m.id) return null;
  const headers = m.payload?.headers ?? [];
  const header = (name: string) =>
    headers.find((h) => h.name?.toLowerCase() === name.toLowerCase())?.value?.trim() ?? '';
  const body = extractBodyText(m.payload).slice(0, maxBodyChars);
  return {
    id: m.id,
    threadId: m.threadId ?? m.id,
    from: header('From') || 'Remetente desconhecido',
    subject: header('Subject') || '(sem assunto)',
    date: header('Date'),
    snippet: String(m.snippet ?? '').trim().slice(0, 300),
    unread: Array.isArray(m.labelIds) ? m.labelIds.includes('UNREAD') : false,
    bodyText: body || String(m.snippet ?? '').trim(),
  };
}

/** Classifies whether an inbound email warrants a proactive WhatsApp Sentinel alert. */
export function classifyEmailPriority(msg: Pick<GmailSummary, 'from' | 'subject' | 'snippet'>): EmailClassification {
  const haystack = `${msg.from} ${msg.subject} ${msg.snippet}`;
  if (VISA_WORK_RE.test(haystack)) {
    return { important: true, category: 'visto_trabalho', reason: 'Trabalho / Visto / Imigração' };
  }
  if (FINANCE_RE.test(haystack)) {
    return { important: true, category: 'financas', reason: 'Finanças / Conta / Pagamento' };
  }
  if (STUDY_RE.test(haystack)) {
    return { important: true, category: 'estudos', reason: 'Estudos (NED College / EBAC)' };
  }
  if (NOISE_RE.test(haystack)) {
    return { important: false, category: 'normal', reason: 'Marketing / Newsletter' };
  }
  if (ACTION_RE.test(haystack)) {
    return { important: true, category: 'pendencia', reason: 'Ação necessária / Prazo / Entrega' };
  }
  return { important: false, category: 'normal', reason: 'Informativo comum' };
}

/** Formats an important email into a concise Commander-style WhatsApp Sentinel alert. */
export function formatEmailAlert(msg: Pick<GmailSummary, 'from' | 'subject' | 'snippet'>, cls: EmailClassification): string {
  const cleanFrom = msg.from.replace(/<[^>]+>/g, '').replace(/"/g, '').trim() || msg.from;
  const snippet = msg.snippet.length > 220 ? `${msg.snippet.slice(0, 219).trimEnd()}…` : msg.snippet;
  return [
    `📧 *Sentinela · E-mail Importante (${cls.reason})*`,
    `- *De:* ${cleanFrom}`,
    `- *Assunto:* ${msg.subject}`,
    snippet ? `- *Resumo:* ${snippet}` : '',
    '',
    'Se quiser que eu leia inteiro ou crie uma tarefa/lembrete a partir dele, é só mandar aqui.',
  ].filter(Boolean).join('\n');
}
