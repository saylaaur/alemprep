#!/bin/bash
# Быстрая проверка кадров без рендера: ./check_all.sh ru id1 id2 ...  (пусто = все уроки)
# Результат: out/check/<id>.<lang>.jsonl (+ .err при падении)
cd "$(dirname "$0")"
LANGX=$1; shift
mkdir -p out/check
ids=("$@"); [ ${#ids[@]} -eq 0 ] && ids=($(ls lessons/*.json | xargs -n1 basename | sed 's/\.json$//'))
printf '%s\n' "${ids[@]}" | xargs -P 2 -I{} bash -c '
  f=out/check/{}.'"$LANGX"'.jsonl; rm -f $f out/check/{}.'"$LANGX"'.err; : > $f
  LESSON=lessons/{}.json LESSON_LANG='"$LANGX"' LESSON_CHECK=$f manim --dry_run --disable_caching -v ERROR lesson.py Lesson >/tmp/chk_{}.log 2>&1 || cp /tmp/chk_{}.log out/check/{}.'"$LANGX"'.err'
