# Конвейер видеоуроков

Урок — это **сценарий** `lessons/<id>.json`. Код писать не нужно: движок (`lesson.py`, Manim) сам рисует сцены,
озвучивает фразы (`tts.py`) и собирает два видео — ru и kk — из одного сценария.

```
python3 content-studio/engine/build.py uniform-motion          # 720p, ru + kk, ~1 мин рендера на 2 мин видео
python3 content-studio/engine/build.py --all -j 4              # все сценарии
TTS=azure AZURE_SPEECH_KEY=… AZURE_SPEECH_REGION=… python3 content-studio/engine/build.py uniform-motion
```
Результат: `out/<id>.<lang>.mp4` и лист кадров `out/<id>.<lang>.png`; без `--no-publish` — ещё `public/lessons/<id>.mp4`, `<id>.kk.mp4`, `<id>.jpg`.
Нужно: Python 3, `pip install manim`, LaTeX с `texlive-lang-cyrillic` и `cm-super`, `dvisvgm`, `ffmpeg`, шрифт Inter Display.

## Как устроен сценарий
```json
{"id": "uniform-motion", "subject": "physics", "book": "uniform-motion",
 "tag": {"ru": "...", "kk": "..."}, "title": {...}, "subtitle": {...},
 "scenes": [{"type": "formula", "kicker": {...}, "beats": [{"say": {"ru": "...", "kk": "..."}, "tex": "s = vt"}]}]}
```
**Шаг (beat)** = одна фраза диктора + одно действие на экране. Шаг длится, пока звучит фраза.
Текст — строка или `{"ru", "kk"}`; формулы в тексте — в `$...$`. В LaTeX (`tex`) кириллица только в `\text{}` и только русские буквы (м, с, кг) — казахские буквы в формулы не ставить.

| type | поля сцены | поля шага |
|---|---|---|
| `title` | (берёт `tag/title/subtitle` урока) | `say` |
| `text` | `kicker`, `title` | `text` — абзац |
| `bullets` | `kicker`, `title`, `ordered` | `item` (текст) или `tex` |
| `formula` | `kicker` | `tex` — новая форма формулы; `box` — обвести часть; `note` — подпись; `match:false` — без перетекания |
| `example` | `problem` (условие), `kicker` | `tex` / `text` — шаг решения; `answer:true` — обвести ответ |
| `graph` | `x:[a,b,шаг]`, `y`, `xlabel`, `ylabel` | `plot:"2*x+1"`, `range`, `label`, `color`; `point:[x,y]`, `label`, `dir`; `area:[a,b]`; `line:[[x1,y1],[x2,y2]]`; `text` — карточка справа |
| `motion` | `range`, `bodies:[{x0,v,color,label}]` | `run: T` — время идёт до T секунд |
| `forces` | `label` тела | `force:{angle,len,label,color}`, `text` |
| `numberline` | `range` | `point`, `open`, `label`; `interval:[a,"inf"]` |
| `table` | `head`, `rows` | `row: N` — показать строки до N |
| `code` | `code` | `line: N` — подсветить; `output` — вывод |
| `geometry` | `points:{"A":[x,y]}` | `polygon`, `segment`+`label`, `angle`+`label`, `right`, `text` |
| `quiz` | `question`, `options` (4), `correct`, `pause` | шаг 1 — вопрос, шаг 2 — разбор |
| `summary` | — | `tex` / `item` — карточки «запиши в тетрадь» |
| `outro` | — | `say` |

Цвета: `green yellow blue red orange white muted`.

## Как Claude пишет сценарии (пачкой)
Вход — книга-конспект `scripts/data/books/<slug>.json`. Правила:
1. Порядок: `title` → живая сцена-крючок (`motion`/`graph`/`geometry`) → определение → формулы → 2 разбора задач формата ЕНТ → график/картинка → ловушки ЕНТ → `quiz` → `summary` → `outro`.
2. 55–70 шагов, ~6–7 тысяч символов речи на язык → 6–8 минут. Фраза — 1–2 простых предложения, разговорно, на «ты».
3. Казахский — сразу полноценный, термины как в учебниках и задачах ЕНТ (см. `content-studio/problems/kk_words.py`).
4. Числа в разборах проверять (формулы и ответы должны сходиться).
5. После записи: `build.py <id> --draft` и посмотреть лист кадров `out/<id>.<lang>.png` — нет ли наложений и обрезанного текста.

## Голос
`tts.py`: `TTS=none` (по умолчанию: без звука, паузы по длине текста), `elevenlabs` или `azure`.
ElevenLabs: русский — `eleven_flash_v2_5` (0,5 кредита за символ), казахский — `eleven_v3` (1 кредит; в Flash казахского нет).
Переменные (вводит человек, в git не идут): `ELEVENLABS_API_KEY`, `TTS_VOICE_RU`, `TTS_VOICE_KK`; модель можно сменить `ELEVEN_MODEL_RU` / `ELEVEN_MODEL_KK`.
`tts.py <сценарий> --dry` — сколько символов и кредитов уйдёт; `tts.py --quota` — остаток кредитов.
Озвучка кэшируется в `cache/tts/` (в git не идёт): при правке одной фразы переозвучивается только она.

## Реестр, проверка установки, правила режиссёра
- `registry.py` — где каждый из 186 уроков на конвейере (книга → сценарий → проверка kk → озвучка → рендер → сайт), `registry.py next` — что брать следующим.
- `doctor.py` — проверка компьютера (manim, LaTeX, ffmpeg, шрифт, ключ, тестовый рендер).
- `docs/development/video-director.md` — правила для Claude, который делает уроки по кругу.
