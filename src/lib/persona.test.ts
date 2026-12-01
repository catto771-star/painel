import { describe, expect, it } from 'vitest';
import { PERSONA_PRESETS, normalizePersona } from './persona';

describe('persona', () => {
  it('returns null for empty or non-object payloads', () => {
    expect(normalizePersona(null)).toBeNull();
    expect(normalizePersona(undefined)).toBeNull();
    expect(normalizePersona({})).toBeNull();
    expect(normalizePersona('comandante')).toBeNull();
  });

  it('normalizes valid personas, trims fields, and deduplicates lists', () => {
    const p = normalizePersona({
      name: '  Comandante  ',
      archetype: 'Oficial militar',
      tone: 'Direto',
      firmness: 'implacavel',
      emojis: 'funcional',
      principles: ['Regra A', 'Regra A', '  Regra B  ', ''],
      rules: ['Sem bajulação'],
      evolution_notes: ['Cobrar mais firme no treino'],
    });
    expect(p).toEqual({
      name: 'Comandante',
      archetype: 'Oficial militar',
      tone: 'Direto',
      firmness: 'implacavel',
      emojis: 'funcional',
      principles: ['Regra A', 'Regra B'],
      rules: ['Sem bajulação'],
      evolution_notes: ['Cobrar mais firme no treino'],
    });
  });

  it('falls back to safe defaults for unknown firmness/emoji values', () => {
    const p = normalizePersona({ name: 'Reacher', firmness: 'turbo', emojis: 'muitos' });
    expect(p?.firmness).toBe('equilibrado');
    expect(p?.emojis).toBe('funcional');
  });

  it('ships valid Comandante preset with all 7 discipline principles', () => {
    const cmd = PERSONA_PRESETS.find((x) => x.id === 'comandante');
    expect(cmd?.persona).not.toBeNull();
    expect(cmd?.persona?.name).toBe('Comandante');
    expect(cmd?.persona?.principles.length).toBe(7);
    expect(normalizePersona(cmd?.persona)).toEqual(cmd?.persona);
  });
});
