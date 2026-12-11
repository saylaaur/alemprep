"""Проверка сценария без рендера: структура, оба языка, длина, формулы LaTeX, выражения графиков.

    python3 content-studio/engine/validate.py <id> [<id> ...]      # или путь к .json
    python3 content-studio/engine/validate.py --all
    python3 content-studio/engine/validate.py <id> --fast          # без сборки формул (только структура и длина)

Выход 0 — всё хорошо; иначе печатает ошибки (✗) и предупреждения (!)."""
import json
import os
import re
import sys
from pathlib import Path

HERE = Path(__file__).parent
LESSONS = HERE / "lessons"
KK_ONLY = re.compile(r"[әғқңөұүһіӘҒҚҢӨҰҮҺІ]")

REQ = {  # обязательные поля сцены
    "title": [], "text": [], "bullets": [], "formula": [], "example": ["problem"], "graph": [], "forces": [],
    "numberline": [], "table": ["head", "rows"], "code": ["code"], "geometry": ["points"], "quiz": ["question", "options", "correct"],
    "summary": [], "outro": [], "motion": ["bodies"],
}
BEAT_KEYS = {"say", "item", "tex", "text", "box", "note", "note_color", "color", "size", "match", "answer", "plot", "range", "label", "label_at",
             "point", "dir", "dashed", "area", "of", "line", "force", "open", "interval", "row", "output", "polygon", "segment", "angle",
             "right", "other", "run"}


def texts_of(v):
    """Все языковые варианты значения: строка → [s], {"ru","kk"} → [ru, kk]."""
    if isinstance(v, dict):
        return [v.get("ru", ""), v.get("kk", "")]
    return [v] if isinstance(v, str) else []


def check(path: Path, fast=False):
    errs, warns = [], []
    try:
        sb = json.load(open(path))
    except Exception as e:
        return [f"JSON не читается: {e}"], [], {}
    for k in ("id", "subject", "title", "scenes"):
        if k not in sb:
            errs.append(f"нет поля {k}")
    if errs:
        return errs, warns, {}
    if sb["id"] != path.stem:
        errs.append(f"id «{sb['id']}» не совпадает с именем файла")
    for k in ("title", "tag", "subtitle"):
        v = sb.get(k)
        if isinstance(v, dict) and not (v.get("ru") and v.get("kk")):
            errs.append(f"{k}: нужны ru и kk")
    chars = {"ru": 0, "kk": 0}
    beats = 0
    types = [sc.get("type") for sc in sb["scenes"]]
    tex_all, rich_all, plots = set(), {"ru": set(), "kk": set()}, []
    for i, sc in enumerate(sb["scenes"]):
        t = sc.get("type")
        where = f"сцена {i} ({t})"
        if t not in REQ:
            errs.append(f"{where}: неизвестный тип"); continue
        for f in REQ[t]:
            if f not in sc:
                errs.append(f"{where}: нет поля {f}")
        if t == "quiz":
            if len(sc.get("options", [])) != 4:
                errs.append(f"{where}: нужно ровно 4 варианта")
            if not 0 <= sc.get("correct", -1) < 4:
                errs.append(f"{where}: correct должен быть 0–3")
            if len(sc.get("beats", [])) < 2:
                errs.append(f"{where}: нужно 2 шага (вопрос и разбор)")
        if t == "geometry":
            pts = sc.get("points", {})
            for b in sc.get("beats", []):
                for key in ("polygon", "segment", "angle", "right"):
                    for p in b.get(key, []) or []:
                        if p not in pts:
                            errs.append(f"{where}: точки {p} нет в points")
        if t == "table":
            n = len(sc.get("head", []))
            for r in sc.get("rows", []):
                if len(r) != n:
                    errs.append(f"{where}: в строке {len(r)} ячеек, в шапке {n}")
        for key in ("problem", "question", "kicker", "title"):
            for s in texts_of(sc.get(key)):
                rich_all["ru" if s is texts_of(sc.get(key))[0] else "kk"].add(s)
        for o in sc.get("options", []) or []:
            for j, s in enumerate(texts_of(o)):
                rich_all[["ru", "kk"][min(j, 1)]].add(s)
        for j, b in enumerate(sc.get("beats", [])):
            beats += 1
            bad = set(b) - BEAT_KEYS
            if bad:
                warns.append(f"{where}, шаг {j}: лишние поля {sorted(bad)}")
            s = b.get("say")
            if s is None:
                if t not in ("title",):
                    warns.append(f"{where}, шаг {j}: нет фразы диктора")
            elif isinstance(s, dict):
                if not (s.get("ru") and s.get("kk")):
                    errs.append(f"{where}, шаг {j}: say без ru или kk")
                else:
                    chars["ru"] += len(s["ru"]); chars["kk"] += len(s["kk"])
                    if KK_ONLY.search(s["ru"]):
                        errs.append(f"{where}, шаг {j}: казахские буквы в русской фразе")
                    for lang in ("ru", "kk"):
                        if "$" in s[lang] or "\\" in s[lang]:
                            errs.append(f"{where}, шаг {j}: формула в речи ({lang}) — пишите словами")
            else:
                errs.append(f"{where}, шаг {j}: say должен быть {{ru, kk}}")
            if b.get("tex"):
                tex_all.add(b["tex"])
            if b.get("label") and t in ("graph", "geometry", "numberline"):
                tex_all.add(b["label"])
            for key in ("item", "text", "note"):
                v = b.get(key)
                if isinstance(v, dict):
                    if not (v.get("ru") and v.get("kk")):
                        errs.append(f"{where}, шаг {j}: {key} без ru или kk")
                    rich_all["ru"].add(v.get("ru", "")); rich_all["kk"].add(v.get("kk", ""))
                elif isinstance(v, str):
                    if re.search(r"[А-Яа-яЁё]", v.replace("$", "")) and t != "code":
                        warns.append(f"{where}, шаг {j}: {key} одной строкой на кириллице — нужен {{ru, kk}}?")
                    rich_all["ru"].add(v); rich_all["kk"].add(v)
            if b.get("plot"):
                plots.append((where, j, b["plot"], b.get("range") or sc.get("x", [-5, 5])))
            f = b.get("force")
            if f and f.get("label"):
                tex_all.add(f["label"])
        if t == "motion":
            for bd in sc.get("bodies", []):
                if bd.get("label"):
                    tex_all.add(bd["label"])
        if t == "table":
            for cell in [*sc.get("head", []), *[c for r in sc.get("rows", []) for c in r]]:
                if isinstance(cell, list):
                    # движок (L в lesson.py) понимает только строку или {ru, kk}
                    errs.append(f"{where}: ячейка таблицы списком {cell!r:.50} — нужен {{ru, kk}}")
            nrows, ncols = len(sc.get("rows", [])), len(sc.get("head", []))
            for i, r in enumerate(sc.get("rows", [])):
                if len(r) != ncols:
                    errs.append(f"{where}: в строке {i + 1} {len(r)} ячеек, а в шапке {ncols}")
            for j, b in enumerate(sc.get("beats", [])):
                if "row" in b and not (isinstance(b["row"], int) and 0 <= b["row"] <= nrows):
                    errs.append(f"{where}, шаг {j}: row={b['row']}, а строк в таблице {nrows} (0 — шапка)")
                for j, s in enumerate(texts_of(cell)):
                    rich_all[["ru", "kk"][min(j, 1)]].add(s)
    for tx in tex_all:
        if KK_ONLY.search(tx):
            errs.append(f"казахские буквы внутри формулы LaTeX: {tx[:60]}")
    for lang in ("ru", "kk"):
        for s in rich_all[lang]:
            for m in re.findall(r"\$([^$]*)\$", s):
                if KK_ONLY.search(m):
                    errs.append(f"казахские буквы внутри $...$: {m[:60]}")
                tex_all.add(m)
            if s.count("$") % 2:
                errs.append(f"непарный $ в тексте: {s[:60]}")
    import numpy as np
    for where, j, e, rng in plots:
        try:
            for x in np.linspace(rng[0], rng[1], 7):
                eval(e, {"np": np, "x": x, "sin": np.sin, "cos": np.cos, "tan": np.tan, "sqrt": np.sqrt, "log": np.log, "exp": np.exp, "abs": abs, "pi": np.pi})
        except Exception as ex:
            errs.append(f"{where}, шаг {j}: график «{e}» не считается: {ex}")
    # длина
    est = {l: chars[l] / {"ru": 14.0, "kk": 13.0}[l] + beats * 0.6 for l in chars}
    if est["ru"] < 300:
        warns.append(f"короткий урок: ~{est['ru'] / 60:.1f} мин (нужно 6–8)")
    if est["ru"] > 600:
        warns.append(f"длинный урок: ~{est['ru'] / 60:.1f} мин (нужно 6–8)")
    if types.count("example") < 2:
        warns.append("меньше двух разборов задач (example)")
    if "quiz" not in types or "summary" not in types:
        warns.append("нет quiz или summary")
    if not fast and not errs:
        os.environ.setdefault("LESSON", str(path))
        import logging
        import tempfile
        from manim import MathTex, config
        config.media_dir = os.path.join(tempfile.gettempdir(), f"alemprep_validate_{os.getpid()}")
        config.verbosity = "ERROR"
        logging.getLogger("manim").setLevel(logging.ERROR)
        sys.path.insert(0, str(HERE))
        import lesson
        for tx in sorted(tex_all):
            try:
                MathTex(tx)
            except Exception as ex:
                errs.append(f"LaTeX не собирается: {tx[:70]} ({str(ex).splitlines()[0][:80]})")
    info = {"beats": beats, "chars_ru": chars["ru"], "chars_kk": chars["kk"], "min_ru": round(est["ru"] / 60, 1), "examples": types.count("example")}
    return errs, warns, info


def main():
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    fast = "--fast" in sys.argv
    if "--all" in sys.argv:
        paths = sorted(p for p in LESSONS.glob("*.json") if not p.stem.startswith("_"))
    else:
        paths = [Path(a) if a.endswith(".json") else LESSONS / f"{a}.json" for a in args]
    bad = 0
    for p in paths:
        errs, warns, info = check(p, fast)
        mark = "✗" if errs else ("!" if warns else "✓")
        print(f"{mark} {p.stem}: {info}")
        for e in errs:
            print(f"   ✗ {e}")
        for w in warns:
            print(f"   ! {w}")
        bad += bool(errs)
    sys.exit(1 if bad else 0)


if __name__ == "__main__":
    main()
