// Shared autonomous multi-step AI conversation engine used by both the web
// assistant (assistant/index.ts) and the WhatsApp agent (whatsapp/index.ts).
import {
  TOOLS, WRITES, checkArgs, history, keyHint, maskKey, modelCandidates, normalizePersona, pickFreeModels,
  skipFor, withoutSkipped, localNow, systemPrompt, type StoredMessage, type UndoSpec,
} from './lib.ts';
import { runTool, scoped, snapshot, type Db } from './tools.ts';

let workingModel: string | null = null;
const skipped = new Map<string, number>();

export type ContentPart = { type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } };
export type Msg = { role: string; content: string | ContentPart[] | null; tool_calls?: unknown[]; tool_call_id?: string };
export type ActionRecord = { tool: string; summary: string; link?: string; undo?: UndoSpec };
export type Reply = { reply: string; actions: ActionRecord[]; model: string };
export type ScreenCtx = { route?: string; label?: string; hint?: string } | null;

export function getWorkingModel(): string | null {
  return workingModel;
}

/** One autonomous multi-step request to Claude Sonnet (or user's selected model) with tools. */
export async function converse(
  db: Db,
  uid: string,
  key: string,
  message: string,
  past: StoredMessage[],
  imageUrl: string | null = null,
  screenContext: ScreenCtx = null,
  channel: 'web' | 'whatsapp' = 'web',
): Promise<Reply> {
  const { data: settings } = await scoped(db, uid).select('user_settings', 'timezone,display_name,display_currency,assistant_model,assistant_persona').maybeSingle();
  const tz = settings?.timezone ?? 'America/Sao_Paulo';
  const userModel = (settings?.assistant_model as string | null) ?? 'openai/gpt-6.2-sol';
  const persona = normalizePersona(settings?.assistant_persona);
  const now = localNow(tz);
  const snap = await snapshot(db, uid, now, tz);
  const userContent: string | ContentPart[] = imageUrl
    ? [{ type: 'text', text: message }, { type: 'image_url', image_url: { url: imageUrl } }]
    : message;
  const sysText = systemPrompt(now, tz, {
    name: settings?.display_name,
    displayCurrency: settings?.display_currency,
    channel,
    screenContext,
    persona,
    ...snap,
  });
  const messages: Msg[] = [
    { role: 'system', content: sysText },
    ...history(past),
    { role: 'user', content: userContent },
  ];
  const actions: ActionRecord[] = [];
  let reply = '';
  let model = '';
  const temperature = persona ? 0.5 : 0.35;
  for (let round = 0; round < 10; round++) {
    const res = await complete(key, messages, userModel, temperature);
    model = res.model;
    const choice = res.message;
    if (!choice.tool_calls?.length) { reply = typeof choice.content === 'string' ? choice.content.trim() : ''; break; }
    messages.push({ role: 'assistant', content: typeof choice.content === 'string' ? choice.content : '', tool_calls: choice.tool_calls });
    for (const call of choice.tool_calls as { id: string; function: { name: string; arguments: string } }[]) {
      let parsed: unknown = {};
      try { parsed = JSON.parse(call.function.arguments || '{}'); } catch { /* checked below */ }
      const checked = checkArgs(call.function.name, parsed);
      const result = checked.ok ? await runTool(db, uid, call.function.name, checked.args, now, tz) : { erro: checked.error };
      if (checked.ok && WRITES.has(call.function.name) && !('erro' in result)) {
        actions.push({
          tool: call.function.name,
          summary: String(result.feito ?? ''),
          ...(typeof result.link === 'string' ? { link: result.link } : {}),
          ...(result.undo ? { undo: result.undo } : {}),
        });
      }
      messages.push({ role: 'tool', tool_call_id: call.id, content: JSON.stringify(result).slice(0, 12000) });
    }
  }
  if (!reply) reply = actions.length ? 'Pronto.' : 'Não consegui responder agora. Tente de novo.';
  return { reply, actions, model };
}

/** Formats system message with ephemeral prompt caching for Anthropic/Gemini models on OpenRouter. */
function withPromptCaching(model: string, messages: Msg[]): unknown[] {
  const supportsExplicitCache = model.startsWith('anthropic/') || model.startsWith('google/');
  if (!supportsExplicitCache) return messages;
  return messages.map((m, idx) => {
    if (idx === 0 && m.role === 'system' && typeof m.content === 'string') {
      return {
        role: 'system',
        content: [{ type: 'text', text: m.content, cache_control: { type: 'ephemeral' } }],
      };
    }
    return m;
  });
}

/** One call to OpenRouter; prefers user's model (GPT-6.2 Sol default) with safe fallbacks. */
export async function complete(key: string, messages: Msg[], userModel?: string | null, temperature = 0.35): Promise<{ model: string; message: Msg }> {
  const preferred = Deno.env.get('OPENROUTER_MODEL') || undefined;
  const candidates = withoutSkipped(modelCandidates(preferred, workingModel, userModel), skipped, Date.now());
  let last = '';
  let noCredits = false;
  let rateLimited = false;
  let catalogChecked = false;
  let retriedWorking = false;
  for (let i = 0; i < candidates.length; i++) {
    const model = candidates[i];
    const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', 'X-Title': 'Painel' },
      body: JSON.stringify({ model, messages: withPromptCaching(model, messages), tools: TOOLS, tool_choice: 'auto', temperature, max_tokens: 2000 }),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data.choices?.[0]?.message) {
      workingModel = model;
      return { model: data.model ?? model, message: data.choices[0].message };
    }
    const detail = data.error?.message ?? `HTTP ${res.status}`;
    if (res.status === 401) {
      const hint = keyHint(key);
      throw new Error(`A chave do OpenRouter foi recusada (${detail})${hint ? `: ${hint}` : ''}. Chave salva: ${maskKey(key)}. Confira o valor salvo no Supabase.`);
    }
    if (res.status === 429 && model === workingModel && !retriedWorking) {
      retriedWorking = true;
      await new Promise((r) => setTimeout(r, 1500));
      i--;
      continue;
    }
    if (skipFor(res.status)) skipped.set(model, Date.now() + skipFor(res.status));
    if (res.status === 402) noCredits = true;
    if (res.status === 429) rateLimited = true;
    last = `${model}: ${detail}`;
    if (i === candidates.length - 1 && !preferred && !catalogChecked) {
      catalogChecked = true;
      for (const free of withoutSkipped(await freeModels(), skipped, Date.now())) if (!candidates.includes(free)) candidates.push(free);
    }
  }
  if (rateLimited) throw new Error(`Os modelos estão ocupados agora. Espere um minuto e tente de novo (${last}).`);
  if (noCredits) throw new Error(`A conta do OpenRouter está sem créditos e nenhum modelo gratuito respondeu agora; recarregue em openrouter.ai ou tente em um minuto (${last}).`);
  throw new Error(`Nenhum modelo de IA respondeu agora (${last}).`);
}

let freeCache: { at: number; ids: string[] } | null = null;

/** Free models that take tools, from OpenRouter's public catalog; kept for an hour. */
async function freeModels(): Promise<string[]> {
  if (freeCache && Date.now() - freeCache.at < 3_600_000) return freeCache.ids;
  const res = await fetch('https://openrouter.ai/api/v1/models').catch(() => null);
  const data = res?.ok ? await res.json().catch(() => null) : null;
  const ids = pickFreeModels(Array.isArray(data?.data) ? data.data : []);
  freeCache = { at: Date.now(), ids };
  return ids;
}
