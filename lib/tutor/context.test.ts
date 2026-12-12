import { describe, expect, it } from 'vitest';
import { BANK, resolveBankItem } from '@/lib/problems/bank';
import { buildTutorContext, describeAnswer, normalizeQuestion, tutorCacheKey } from './context';

const single = BANK.find((it) => it.kind === 'single' && it.kk)!;
const multi = BANK.find((it) => it.kind === 'multi')!;
const match = BANK.find((it) => it.kind === 'match')!;

describe('describeAnswer', () => {
  it('maps the shuffled on-page index back to the option text', () => {
    const q = resolveBankItem(single, 'ru');
    expect(describeAnswer(single, 'ru', 2)).toBe(q.options[2]);
    expect(describeAnswer(single, 'ru', q.correct)).toBe(single.ru.options[0]);
  });

  it('describes multi and match answers and rejects garbage', () => {
    expect(describeAnswer(multi, 'ru', 0b11)?.split('; ')).toHaveLength(2);
    expect(describeAnswer(match, 'ru', 1 + 8 * 2)).toContain('→');
    expect(describeAnswer(single, 'ru', -1)).toBeNull();
    expect(describeAnswer(single, 'ru', 99)).toBeNull();
    expect(describeAnswer(single, 'ru', undefined)).toBeNull();
  });
});

describe('buildTutorContext', () => {
  it('keeps the correct answer and solution out of a hint before the student answers', () => {
    const ctx = buildTutorContext(single, 'ru', 'hint', { answered: false });
    expect(ctx).toContain(single.ru.question);
    expect(ctx).not.toContain('Верный ответ');
    expect(ctx).not.toContain(single.ru.solution);
  });

  it('includes the student answer, correct answer and solution after answering', () => {
    const ctx = buildTutorContext(single, 'kk', 'explain', { answered: true, answer: 'X' });
    expect(ctx).toContain('Ответ ученика: X');
    expect(ctx).toContain(`Верный ответ: ${single.kk!.options[0]}`);
    expect(ctx).toContain(single.kk!.solution);
  });
});

describe('tutorCacheKey', () => {
  const base = { problemId: single.id, locale: 'ru' as const };

  it('shares answers for the same question asked in a different form', () => {
    const a = tutorCacheKey({ ...base, mode: 'ask', question: 'Почему  так?' });
    const b = tutorCacheKey({ ...base, mode: 'ask', question: 'почему так' });
    expect(a).toBe(b);
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(normalizeQuestion('  А  что ЭТО?! ')).toBe('а что это');
  });

  it('separates language, mode, the student answer and the answered state', () => {
    const keys = new Set([
      tutorCacheKey({ ...base, mode: 'hint' }),
      tutorCacheKey({ ...base, locale: 'kk', mode: 'hint' }),
      tutorCacheKey({ ...base, mode: 'explain', answer: 'A' }),
      tutorCacheKey({ ...base, mode: 'explain', answer: 'B' }),
      tutorCacheKey({ ...base, mode: 'ask', question: 'q', answered: false }),
      tutorCacheKey({ ...base, mode: 'ask', question: 'q', answered: true }),
    ]);
    expect(keys.size).toBe(6);
    // Подсказка не зависит от ответа ученика — один кэш на задачу.
    expect(tutorCacheKey({ ...base, mode: 'hint', answer: 'A' })).toBe(tutorCacheKey({ ...base, mode: 'hint' }));
  });
});
