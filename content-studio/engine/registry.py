"""Реестр видеоуроков: где каждый урок на конвейере и сколько он стоил.

    python3 content-studio/engine/registry.py              # сводка по этапам и предметам
    python3 content-studio/engine/registry.py list physics # подробно по предмету
    python3 content-studio/engine/registry.py next         # какой урок брать следующим
    python3 content-studio/engine/registry.py done <id> kk_review   # отметить ручной этап
    python3 content-studio/engine/registry.py note <id> "текст"     # заметка к уроку
    python3 content-studio/engine/registry.py metric <id> script_min=12 render_min=3

Этапы (по порядку): book → storyboard → kk_review → voice → render → site.
book, storyboard, voice, render, site определяются по файлам сами; kk_review отмечает человек.
Ручные отметки, заметки и замеры хранятся в registry.json рядом (его можно коммитить)."""
import json
import sys
from pathlib import Path

HERE = Path(__file__).parent
ROOT = HERE.parent.parent
REG = HERE / "registry.json"
CATALOG = ROOT / "scripts" / "data" / "books-catalog.json"
BOOKS = ROOT / "scripts" / "data" / "books"
LESSONS = HERE / "lessons"
OUT = HERE / "out"
PUBLIC = ROOT / "public" / "lessons"
STAGES = ["book", "storyboard", "kk_review", "voice", "render", "site"]
SUBJ = {"math": "Математика", "physics": "Физика", "informatics": "Информатика"}


def catalog():
    d = json.load(open(CATALOG))["subjects"]
    order = 0
    for subj, sections in d.items():
        for sec, books in sections.items():
            for b in books:
                order += 1
                yield {"id": b["slug"], "subject": subj, "section": sec, "ru": b["name_ru"], "kk": b["name_kk"], "order": order}


def load():
    return json.load(open(REG)) if REG.exists() else {}


def save(reg):
    REG.write_text(json.dumps(reg, ensure_ascii=False, indent=1, sort_keys=True) + "\n")


def voiced(lesson_id):
    sys.path.insert(0, str(HERE))
    import tts
    if tts.provider() == "none":
        return False
    sb = json.load(open(LESSONS / f"{lesson_id}.json"))
    return all(v["voiced"] == v["lines"] for v in tts.stats(sb, ["ru", "kk"]).values())


def status(item, reg):
    lid = item["id"]
    r = reg.get(lid, {})
    st = {
        "book": (BOOKS / f"{lid}.json").exists(),
        "storyboard": (LESSONS / f"{lid}.json").exists(),
        "kk_review": bool(r.get("kk_review")),
        "voice": bool(r.get("voice")) or ((LESSONS / f"{lid}.json").exists() and voiced(lid)),
        "render": all((OUT / f"{lid}.{l}.mp4").exists() for l in ("ru", "kk")) or (PUBLIC / f"{lid}.kk.mp4").exists(),
        "site": (PUBLIC / f"{lid}.mp4").exists() and (PUBLIC / f"{lid}.kk.mp4").exists(),
    }
    stage = next((s for s in STAGES if not st[s]), "done")
    return st, stage


def main():
    reg = load()
    items = list(catalog())
    cmd = sys.argv[1] if len(sys.argv) > 1 else "summary"
    if cmd == "summary":
        print(f"Уроков в каталоге: {len(items)}")
        for subj in SUBJ:
            sub = [i for i in items if i["subject"] == subj]
            counts = {s: sum(status(i, reg)[0][s] for i in sub) for s in STAGES}
            print(f"  {SUBJ[subj]:12} {len(sub):3}  " + "  ".join(f"{s}:{counts[s]}" for s in STAGES))
        spent = sum(v.get("credits", 0) for v in reg.values())
        mins = [v["script_min"] for v in reg.values() if "script_min" in v]
        print(f"Потрачено кредитов ElevenLabs (по замерам): {spent:,.0f}")
        if mins:
            print(f"Среднее время на сценарий: {sum(mins) / len(mins):.0f} мин (по {len(mins)} урокам)")
    elif cmd == "list":
        subj = sys.argv[2] if len(sys.argv) > 2 else None
        for i in items:
            if subj and i["subject"] != subj:
                continue
            st, stage = status(i, reg)
            marks = "".join("●" if st[s] else "·" for s in STAGES)
            print(f"{i['order']:3} {marks} {stage:10} {i['id']:34} {i['ru'][:60]}")
        print("Колонки ●: " + " → ".join(STAGES))
    elif cmd == "next":
        # сначала доделываем начатое, затем — первый урок с готовой книгой без сценария, затем — без книги
        def rank(i):
            st, stage = status(i, reg)
            if stage == "done":
                return (9, i["order"])
            started = st["storyboard"]
            return (0 if started else (1 if st["book"] else 2), i["order"])
        nxt = min(items, key=rank)
        st, stage = status(nxt, reg)
        print(json.dumps({"id": nxt["id"], "subject": nxt["subject"], "title_ru": nxt["ru"], "title_kk": nxt["kk"], "stage": stage,
                          "book": f"scripts/data/books/{nxt['id']}.json" if st["book"] else None,
                          "storyboard": f"content-studio/engine/lessons/{nxt['id']}.json"}, ensure_ascii=False, indent=1))
    elif cmd == "done":
        lid, stg = sys.argv[2], sys.argv[3]
        reg.setdefault(lid, {})[stg] = True
        save(reg); print(f"{lid}: {stg} ✓")
    elif cmd == "note":
        lid = sys.argv[2]
        reg.setdefault(lid, {}).setdefault("notes", []).append(" ".join(sys.argv[3:]))
        save(reg); print("записано")
    elif cmd == "metric":
        lid = sys.argv[2]
        for kv in sys.argv[3:]:
            k, v = kv.split("=", 1)
            reg.setdefault(lid, {})[k] = float(v)
        save(reg); print("записано")
    else:
        print(__doc__)


if __name__ == "__main__":
    main()
