/**
 * ИИ-репетитор для задач банка (lib/problems/bank): режимы, сборка контекста
 * для модели и ключ кэша. Чистая логика без сети и БД — тестируется напрямую.
 * Вызов модели, лимиты и кэш — в lib/tutor/actions.ts.
 */

import { createHash } from 'node:crypto';
import { resolveBankItem, type BankItem } from '@/lib/problems/bank';
import { MATCH_BASE } from '@/lib/lessons/shuffle';
import type { TutorLocale, TutorMode } from './modes';

export { TUTOR_MAX_QUESTION_LENGTH, TUTOR_MODES, type TutorLocale, type TutorMode } from './modes';

const LETTERS = 'ABCDEF';

/** Текст ответа ученика по индексу из интерфейса (варианты на странице перемешаны — восстанавливаем тем же resolveBankItem). */
export function describeAnswer(item: BankItem, locale: TutorLocale, answer: number | undefined): string | null {
  if (answer === undefined || !Number.isInteger(answer) || answer < 0) return null;
  const q = resolveBankItem(item, locale);
  if (q.rows) {
    const a = answer % MATCH_BASE;
    const b = Math.floor(answer / MATCH_BASE);
    if (a >= q.options.length || b >= q.options.length) return null;
    return `${q.rows[0]} → ${q.options[a]}; ${q.rows[1]} → ${q.options[b]}`;
  }
  if (q.multi) {
    const picked = q.options.filter((_, i) => answer & (1 << i));
    return picked.length ? picked.join('; ') : null;
  }
  return q.options[answer] ?? null;
}

function correctText(item: BankItem, locale: TutorLocale): string {
  const q = resolveBankItem(item, locale);
  return describeAnswer(item, locale, q.correct) ?? '';
}

/** Нормализация свободного вопроса для кэша: регистр, пробелы, знаки препинания в конце. */
export function normalizeQuestion(text: string): string {
  return text.toLowerCase().replace(/\s+/g, ' ').replace(/[?!.…\s]+$/u, '').trim();
}

/** Ключ кэша: одна и та же задача, язык, режим и одинаковый ответ/вопрос ученика → один и тот же ответ репетитора. */
export function tutorCacheKey(input: {
  problemId: string;
  locale: TutorLocale;
  mode: TutorMode;
  answered?: boolean;
  answer?: string | null;
  question?: string;
}): string {
  const parts = [
    'tutor-v1',
    input.problemId,
    input.locale,
    input.mode,
    input.mode === 'explain' || input.mode === 'simpler' ? (input.answer ?? '') : '',
    input.mode === 'ask' ? `${input.answered ? 'after' : 'before'}:${normalizeQuestion(input.question ?? '')}` : '',
  ];
  return createHash('sha256').update(parts.join('\u0000')).digest('hex');
}

const MODE_INSTRUCTIONS: Record<TutorMode, { ru: string; kk: string }> = {
  hint: {
    ru: 'Режим «подсказка». Ученик ещё не ответил. Дай ОДНУ наводящую подсказку: какой закон, формулу или первый шаг применить. НЕ называй ответ, НЕ считай до конца и не указывай верный вариант.',
    kk: 'Режим «подсказка». Ученик ещё не ответил. Дай ОДНУ наводящую подсказку: какой закон, формулу или первый шаг применить. НЕ называй ответ, НЕ считай до конца и не указывай верный вариант.',
  },
  explain: {
    ru: 'Режим «разбор». Ученик уже ответил. Если ответ неверный — коротко покажи, в каком месте ошибка, затем дай верное решение по шагам. Если верный — подтверди и объясни ключевую идею.',
    kk: 'Режим «разбор». Ученик уже ответил. Если ответ неверный — коротко покажи, в каком месте ошибка, затем дай верное решение по шагам. Если верный — подтверди и объясни ключевую идею.',
  },
  simpler: {
    ru: 'Режим «объясни проще». Объясни решение очень простыми словами, как младшему, с бытовым примером или аналогией. Без лишних терминов.',
    kk: 'Режим «объясни проще». Объясни решение очень простыми словами, как младшему, с бытовым примером или аналогией. Без лишних терминов.',
  },
  ask: {
    ru: 'Режим «вопрос ученика». Ответь на вопрос ученика именно по этой задаче. Если ученик ещё не ответил на задачу, не называй ответ — только подведи к нему.',
    kk: 'Режим «вопрос ученика». Ответь на вопрос ученика именно по этой задаче. Если ученик ещё не ответил на задачу, не называй ответ — только подведи к нему.',
  },
};

/**
 * Контекст задачи для модели. Верный ответ и решение попадают в контекст
 * только когда ученик уже ответил (answered), иначе подсказка его выдаст.
 */
export function buildTutorContext(
  item: BankItem,
  locale: TutorLocale,
  mode: TutorMode,
  opts: { answered: boolean; answer?: string | null; question?: string },
): string {
  const side = (locale === 'kk' && item.kk) || item.ru;
  const q = resolveBankItem(item, locale);
  const lines: string[] = [];
  if (side.context) lines.push(`Общее условие блока задач:\n${side.context}`);
  lines.push(`Задача:\n${side.question}`);
  if (q.rows) {
    lines.push(`Нужно сопоставить:\n${q.rows.map((r, i) => `${i + 1}) ${r}`).join('\n')}\nВарианты:\n${q.options.map((o, i) => `${LETTERS[i]}) ${o}`).join('\n')}`);
  } else {
    lines.push(`Варианты${q.multi ? ' (верных может быть несколько)' : ''}:\n${q.options.map((o, i) => `${LETTERS[i]}) ${o}`).join('\n')}`);
  }
  if (opts.answered) {
    lines.push(`Ответ ученика: ${opts.answer ?? 'не указан'}`);
    lines.push(`Верный ответ: ${correctText(item, locale)}`);
    lines.push(`Решение из учебника (опирайся на него):\n${side.solution}`);
  }
  if (mode === 'ask' && opts.question) lines.push(`Вопрос ученика: ${opts.question}`);
  lines.push(MODE_INSTRUCTIONS[mode][locale]);
  return lines.join('\n\n');
}
