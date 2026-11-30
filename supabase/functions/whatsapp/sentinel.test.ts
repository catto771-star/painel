import { describe, expect, it } from 'vitest';
import { evaluateSentinel, type SentinelInput } from './sentinel';

const baseInput: SentinelInput = {
  today: '2026-11-28',
  tomorrow: '2026-11-29',
  hour: 16,
  overdueTaskIds: [],
  overdueTaskTitles: [],
  budgets: [],
  billsTomorrow: [],
  waterMlToday: 1800,
  waterGoalMl: 2500,
};

describe('whatsapp proactive sentinel', () => {
  it('emits overdue task alert with 1-tap reschedule button when >= 2 overdue tasks', () => {
    const alerts = evaluateSentinel({
      ...baseInput,
      overdueTaskIds: ['t1', 't2', 't3'],
      overdueTaskTitles: ['Pagar luz', 'Revisar contrato', 'Enviar email'],
    }, new Set());
    expect(alerts).toHaveLength(1);
    expect(alerts[0].key).toBe('sentinel:overdue:2026-11-28');
    expect(alerts[0].action?.type).toBe('reschedule_overdue_today');
    expect(alerts[0].action?.yesLabel).toBe('Mover para hoje');
  });

  it('emits budget alerts at 80% and 100% and deduplicates via sentKeys', () => {
    const input: SentinelInput = {
      ...baseInput,
      budgets: [
        { category: 'Alimentação', spent: 420, limit: 500, currency: 'EUR' },
        { category: 'Lazer', spent: 250, limit: 200, currency: 'EUR' },
        { category: 'Transporte', spent: 50, limit: 200, currency: 'EUR' },
      ],
    };
    const first = evaluateSentinel(input, new Set());
    expect(first).toHaveLength(2);
    expect(first[0].body).toContain('84%');
    expect(first[1].body).toContain('125%');

    const second = evaluateSentinel(input, new Set(first.map((a) => a.key)));
    expect(second).toHaveLength(0);
  });

  it('emits bills due tomorrow and afternoon hydration check with 1-tap +300ml button', () => {
    const alerts = evaluateSentinel({
      ...baseInput,
      hour: 16,
      billsTomorrow: [{ description: 'Aluguel', amount: 1200, currency: 'EUR' }],
      waterMlToday: 600,
      waterGoalMl: 2500,
    }, new Set());
    expect(alerts).toHaveLength(2);
    expect(alerts[0].key).toBe('sentinel:bills_tomorrow:2026-11-29');
    expect(alerts[1].key).toBe('sentinel:water:2026-11-28');
    expect(alerts[1].action?.type).toBe('log_water_300');
  });

  it('stays silent outside allowed hours or when metrics are healthy', () => {
    const alerts = evaluateSentinel({
      ...baseInput,
      hour: 7,
      overdueTaskIds: ['t1', 't2'],
      overdueTaskTitles: ['A', 'B'],
      billsTomorrow: [{ description: 'Internet', amount: 50, currency: 'EUR' }],
      waterMlToday: 0,
      waterGoalMl: 2500,
    }, new Set());
    expect(alerts).toHaveLength(0);
  });

  it('emits > €50 ad-hoc impulse brake alert with 5x future cost calculation', () => {
    const alerts = evaluateSentinel({
      ...baseInput,
      largeAdhocSpends: [{ id: 'tx-99', description: 'Jaqueta nova', amount: 80, currency: 'EUR', category: 'Compras' }],
    }, new Set());
    expect(alerts).toHaveLength(1);
    expect(alerts[0].key).toBe('sentinel:adhoc50:tx-99');
    expect(alerts[0].body).toContain('€ 400,00');
    expect(alerts[0].body).toContain('Pausa de 24h');
  });
});
