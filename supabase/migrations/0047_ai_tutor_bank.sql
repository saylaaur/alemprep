-- ИИ-репетитор для задач из банка (lib/problems/bank) и кэш его ответов.
--
-- 1) tutor_answers — готовые ответы репетитора. Ключ — хеш (задача, язык,
--    режим, ответ ученика / текст вопроса). Если другой ученик спросит то же
--    самое по той же задаче, ответ берётся отсюда и модель не вызывается.
--    Содержимое — только текст объяснения к задаче банка, без личных данных:
--    user_id не хранится. Читает и пишет только серверный service_role клиент.
-- 2) Дневная норма запросов к ИИ: 5 → 10 (синхронно с AI_DAILY_LIMIT в lib/assistant.ts).

CREATE TABLE IF NOT EXISTS public.tutor_answers (
  cache_key  TEXT PRIMARY KEY CHECK (char_length(cache_key) = 64),
  problem_id TEXT NOT NULL CHECK (char_length(problem_id) BETWEEN 1 AND 60),
  locale     TEXT NOT NULL CHECK (locale IN ('ru', 'kk')),
  mode       TEXT NOT NULL CHECK (mode IN ('hint', 'explain', 'simpler', 'ask')),
  answer     TEXT NOT NULL CHECK (char_length(answer) BETWEEN 1 AND 4000),
  model      TEXT NOT NULL,
  hits       INT  NOT NULL DEFAULT 0 CHECK (hits >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_hit_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS tutor_answers_problem_idx ON public.tutor_answers (problem_id, locale);

-- RLS включён и политик нет: ученикам таблица недоступна ни на чтение, ни на запись.
ALTER TABLE public.tutor_answers ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.tutor_answers FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.tutor_answers TO service_role;

-- Счётчик попаданий в кэш — одной атомарной операцией, только для service_role.
CREATE OR REPLACE FUNCTION public.touch_tutor_answer(p_cache_key TEXT)
RETURNS VOID
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $$
  UPDATE public.tutor_answers
     SET hits = hits + 1, last_hit_at = now()
   WHERE cache_key = p_cache_key;
$$;

REVOKE ALL ON FUNCTION public.touch_tutor_answer(TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.touch_tutor_answer(TEXT) TO service_role;

-- Дневная норма 10 запросов (было 5 в 0021). Тело функции то же, меняется только число.
CREATE OR REPLACE FUNCTION public.consume_ai_daily_quota()
RETURNS INT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id UUID := auth.uid();
  v_usage_date DATE := timezone('Asia/Almaty', now())::DATE;
  v_count INT;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'authentication required' USING ERRCODE = '42501';
  END IF;

  INSERT INTO public.ai_usage (user_id, usage_date, count)
  VALUES (v_user_id, v_usage_date, 1)
  ON CONFLICT (user_id, usage_date) DO UPDATE
    SET count = public.ai_usage.count + 1
    WHERE public.ai_usage.count < 10
  RETURNING count INTO v_count;

  RETURN v_count;
END;
$$;

REVOKE ALL ON FUNCTION public.consume_ai_daily_quota() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.consume_ai_daily_quota() TO authenticated;
