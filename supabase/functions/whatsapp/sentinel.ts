// Pure trigger engine for the proactive WhatsApp Sentinel (heartbeat).
// Evaluates live user metrics and produces concise, deduplicated alerts —
// optionally paired with 1-tap interactive WhatsApp approval buttons.

export type SentinelActionType = 'reschedule_overdue_today' | 'log_water_300';

export interface SentinelBudget {
  category: string;
  spent: number;
  limit: number;
  currency?: string;
}

export interface SentinelBill {
  description: string;
  amount: number;
  currency?: string;
}

export interface SentinelAdhocSpend {
  id: string;
  description: string;
  amount: number;
  currency?: string;
  category?: string;
}

export interface SentinelInput {
  today: string;        // YYYY-MM-DD in user's timezone
  tomorrow: string;     // YYYY-MM-DD in user's timezone
  hour: number;         // 0..23 in user's timezone
  overdueTaskIds: string[];
  overdueTaskTitles: string[];
  budgets: SentinelBudget[];
  billsTomorrow: SentinelBill[];
  waterMlToday: number;
  waterGoalMl: number;
  largeAdhocSpends?: SentinelAdhocSpend[];
}

export interface SentinelAlert {
  key: string;
  body: string;
  action?: {
    type: SentinelActionType;
    payload: Record<string, unknown>;
    yesLabel: string;
    noLabel: string;
  };
}

function fmtMoney(amount: number, currency = 'BRL'): string {
  const sym = currency === 'EUR' ? '€' : currency === 'USD' ? 'US$' : 'R$';
  return `${sym} ${amount.toFixed(2).replace('.', ',')}`;
}

/**
 * Evaluates proactive triggers for a user and filters out alerts already logged
 * in `sentKeys` (backed by notification_log) so the agent never spams.
 */
export function evaluateSentinel(input: SentinelInput, sentKeys: Set<string>): SentinelAlert[] {
  const alerts: SentinelAlert[] = [];
  const month = input.today.slice(0, 7);

  // 1) Overdue tasks check (morning, >= 09:00): offer 1-tap reschedule to today.
  if (input.hour >= 9 && input.hour <= 20 && input.overdueTaskIds.length >= 2) {
    const key = `sentinel:overdue:${input.today}`;
    if (!sentKeys.has(key)) {
      const sample = input.overdueTaskTitles.slice(0, 3).map((t) => `- ${t}`).join('\n');
      const extra = input.overdueTaskTitles.length > 3 ? `\n_(+ ${input.overdueTaskTitles.length - 3} outra(s))_` : '';
      alerts.push({
        key,
        body: `⚠️ *Sentinela · Tarefas atrasadas*\nVocê tem *${input.overdueTaskIds.length} tarefas atrasadas*:\n${sample}${extra}\n\nVai executar hoje ou continuar adiando?`,
        action: {
          type: 'reschedule_overdue_today',
          payload: { task_ids: input.overdueTaskIds.slice(0, 30), target_date: input.today },
          yesLabel: 'Mover para hoje',
          noLabel: 'Agora não',
        },
      });
    }
  }

  // 2) Monthly category budget threshold alerts (80% warning, 100% exceeded).
  for (const b of input.budgets) {
    if (b.limit <= 0 || b.spent <= 0) continue;
    const pct = Math.round((b.spent / b.limit) * 100);
    if (pct < 80) continue;
    const tier = pct >= 100 ? '100' : '80';
    const slug = b.category.toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 32);
    const key = `sentinel:budget:${month}:${slug}:${tier}`;
    if (sentKeys.has(key)) continue;
    const headline = pct >= 100 ? 'Orçamento estourado' : 'Orçamento em 80%+';
    alerts.push({
      key,
      body: `🚨 *Sentinela · ${headline}*\nCategoria *${b.category}*: *${pct}%* usado (${fmtMoney(b.spent, b.currency)} de ${fmtMoney(b.limit, b.currency)}). Segure a mão.`,
    });
  }

  // 2b) Impulse spend brake (> €50 ad-hoc non-fixed spend): enforce 24h pause + 5x rule awareness.
  for (const sp of input.largeAdhocSpends ?? []) {
    const key = `sentinel:adhoc50:${sp.id}`;
    if (sentKeys.has(key)) continue;
    const fiveX = fmtMoney(sp.amount * 5, sp.currency);
    alerts.push({
      key,
      body: `🛑 *Sentinela · Freio de Impulso (> € 50)*\nGasto avulso registrado: *${sp.description}* (${fmtMoney(sp.amount, sp.currency)} · ${sp.category ?? 'Avulso'}).\n\n- Custo futuro (Regra 5×): *${fiveX}*\n- Passou pela *Pausa de 24h* ou foi impulso?`,
    });
  }

  // 3) Pending bills due tomorrow (alert once, from 10:00 onwards).
  if (input.hour >= 10 && input.hour <= 21 && input.billsTomorrow.length > 0) {
    const key = `sentinel:bills_tomorrow:${input.tomorrow}`;
    if (!sentKeys.has(key)) {
      const lines = input.billsTomorrow.slice(0, 5).map((b) => `- ${b.description}: ${fmtMoney(b.amount, b.currency)}`).join('\n');
      alerts.push({
        key,
        body: `📌 *Sentinela · Contas vencendo amanhã*\n${lines}\n\nSe já quitou alguma, avise aqui para dar baixa.`,
      });
    }
  }

  // 4) Afternoon hydration check (15:00–20:00): if below 45% of daily water goal, offer 1-tap +300 ml.
  if (input.hour >= 15 && input.hour <= 20 && input.waterGoalMl >= 1000 && input.waterMlToday < input.waterGoalMl * 0.45) {
    const key = `sentinel:water:${input.today}`;
    if (!sentKeys.has(key)) {
      const pct = Math.round((input.waterMlToday / input.waterGoalMl) * 100);
      alerts.push({
        key,
        body: `💧 *Sentinela · Hidratação abaixo da meta*\nRegistrado hoje: *${input.waterMlToday} ml* (${pct}% de ${input.waterGoalMl} ml). Sem desculpa — mande 300 ml pra dentro agora.`,
        action: {
          type: 'log_water_300',
          payload: { ml: 300, date: input.today },
          yesLabel: '+300 ml agora',
          noLabel: 'Depois',
        },
      });
    }
  }

  return alerts;
}
