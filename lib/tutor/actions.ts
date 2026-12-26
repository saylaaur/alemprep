'use server';

import Anthropic from '@anthropic-ai/sdk';
import { createClient as createSupabaseAdminClient } from '@supabase/supabase-js';
import { createClient } from '@/lib/supabase/server';
import { AI_DAILY_LIMIT, assistantSystemPrompt, isGlobalBudgetExhausted, resolveModel } from '@/lib/assistant';
import { BANK, type BankItem } from '@/lib/problems/bank';
import {
  buildTutorContext,
  describeAnswer,
  TUTOR_MAX_QUESTION_LENGTH,
  TUTOR_MODES,
  tutorCacheKey,
  type TutorLocale,
  type TutorMode,
} from './context';

const TUTOR_MAX_TOKENS = 450;
const PRODUCT_TIME_ZONE = 'Asia/Almaty';

let bankIndex: Map<string, BankItem> | null = null;
function findItem(id: string): BankItem | undefined {
  bankIndex ??= new Map(BANK.map((it) => [it.id, it]));
  return bankIndex.get(id);
}

/** Серверный клиент для кэша ответов и общего счётчика: ключ service role живёт только на сервере. */
function createServiceClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!url || !key) return null;
  return createSupabaseAdminClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

function productDateStr(date: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: PRODUCT_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(date);
  const value = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value ?? '';
  return `${value('year')}-${value('month')}-${value('day')}`;
}

export type AskTutorResult =
  | { ok: true; answer: string; remaining: number; cached: boolean }
  | { ok: false; error: 'unauthenticated' | 'not-found' | 'invalid-input' | 'daily-limit' | 'global-limit' | 'unavailable' | 'model-error' };

/**
 * ИИ-репетитор по задаче банка. Каждый запрос списывает одну единицу общей
 * дневной нормы (AI_DAILY_LIMIT, бесплатно). Если такой же запрос по этой задаче
 * уже задавали, ответ берётся из кэша tutor_answers — модель не вызывается.
 */
export async function askTutor(input: {
  problemId: unknown;
  mode: unknown;
  locale: unknown;
  answered: unknown;
  answer?: unknown;
  question?: unknown;
}): Promise<AskTutorResult> {
  // Рантайм-проверки: типы стираются на границе server action.
  if (typeof input.problemId !== 'string' || !TUTOR_MODES.includes(input.mode as TutorMode)) return { ok: false, error: 'invalid-input' };
  const mode = input.mode as TutorMode;
  const locale: TutorLocale = input.locale === 'kk' ? 'kk' : 'ru';
  const answered = input.answered === true;
  if (mode === 'explain' && !answered) return { ok: false, error: 'invalid-input' };
  const item = findItem(input.problemId);
  if (!item) return { ok: false, error: 'not-found' };
  let question: string | undefined;
  if (mode === 'ask') {
    question = typeof input.question === 'string' ? input.question.trim() : '';
    if (!question || question.length > TUTOR_MAX_QUESTION_LENGTH) return { ok: false, error: 'invalid-input' };
  }
  const answerText = answered && typeof input.answer === 'number' ? describeAnswer(item, locale, input.answer) : null;

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: 'unauthenticated' };

  const service = createServiceClient();
  const apiKey = process.env.ANTHROPIC_API_KEY?.trim();
  if (!service) return { ok: false, error: 'unavailable' };

  // Предварительная проверка личной нормы, чтобы не обращаться к кэшу и модели зря.
  const { data: usageRow } = await supabase.from('ai_usage').select('count').eq('user_id', user.id).eq('usage_date', productDateStr()).maybeSingle();
  if (((usageRow as { count: number } | null)?.count ?? 0) >= AI_DAILY_LIMIT) return { ok: false, error: 'daily-limit' };

  const cacheKey = tutorCacheKey({ problemId: item.id, locale, mode, answered, answer: answerText, question });
  const { data: cachedRow } = await service.from('tutor_answers').select('answer').eq('cache_key', cacheKey).maybeSingle();
  const cachedAnswer = (cachedRow as { answer: string } | null)?.answer;

  if (!cachedAnswer) {
    // Общий потолок расходов проекта проверяем только когда реально пойдём к модели.
    const { data: globalCount } = await supabase.rpc('get_ai_global_usage_count');
    if (isGlobalBudgetExhausted((globalCount as number | null) ?? 0)) return { ok: false, error: 'global-limit' };
    if (!apiKey) return { ok: false, error: 'unavailable' };
  }

  // Атомарное списание нормы (SECURITY DEFINER, привязано к auth.uid()).
  const { data: consumedRaw, error: consumeError } = await supabase.rpc('consume_ai_daily_quota');
  if (consumeError) return { ok: false, error: 'unavailable' };
  if (typeof consumedRaw !== 'number') return { ok: false, error: 'daily-limit' };
  const remaining = Math.max(0, AI_DAILY_LIMIT - consumedRaw);

  if (cachedAnswer) {
    await service.rpc('touch_tutor_answer', { p_cache_key: cacheKey });
    return { ok: true, answer: cachedAnswer, remaining, cached: true };
  }

  try {
    const model = resolveModel('TUTOR_MODEL', resolveModel('ASSISTANT_MODEL', 'claude-haiku-4-5-20251001'));
    const client = new Anthropic({ apiKey });
    const response = await client.messages.create({
      model,
      max_tokens: TUTOR_MAX_TOKENS,
      system: assistantSystemPrompt(locale),
      messages: [{ role: 'user', content: buildTutorContext(item, locale, mode, { answered, answer: answerText, question }) }],
    });
    const answer = response.content
      .filter((b): b is Anthropic.Messages.TextBlock => b.type === 'text')
      .map((b) => b.text)
      .join('')
      .trim()
      .slice(0, 4000);
    if (!answer) return { ok: false, error: 'model-error' };

    // Best-effort: сохранить ответ для следующих учеников и учесть расход. Ошибка записи не мешает ответу.
    await service.from('tutor_answers').upsert({ cache_key: cacheKey, problem_id: item.id, locale, mode, answer, model }, { onConflict: 'cache_key', ignoreDuplicates: true });
    await service.rpc('increment_ai_global_usage', { p_input: response.usage.input_tokens, p_output: response.usage.output_tokens });
    return { ok: true, answer, remaining, cached: false };
  } catch {
    return { ok: false, error: 'model-error' };
  }
}
