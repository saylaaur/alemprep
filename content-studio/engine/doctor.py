"""Проверка, что на компьютере всё готово для конвейера. Запуск: python3 content-studio/engine/doctor.py
Печатает ✓ / ✗ по каждому пункту и как исправить. Последний шаг — тестовый рендер 2 секунд видео."""
import os
import platform
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).parent
ok_all = True


def check(name, ok, fix=""):
    global ok_all
    print(f"{'✓' if ok else '✗'} {name}" + ("" if ok else f"\n    → {fix}"))
    ok_all &= bool(ok)


def main():
    osname = platform.system()
    print(f"Система: {osname} {platform.release()}, Python {sys.version.split()[0]}\n")
    check("Python 3.10+", sys.version_info >= (3, 10), "поставьте Python 3.11 или новее: python.org/downloads")
    try:
        import manim
        check(f"manim {manim.__version__}", True)
    except ImportError:
        check("manim", False, "pip install manim   (на Linux сначала: sudo apt install libpango1.0-dev libcairo2-dev pkg-config)")
    check("ffmpeg", shutil.which("ffmpeg") and shutil.which("ffprobe"),
          {"Darwin": "brew install ffmpeg", "Windows": "winget install Gyan.FFmpeg"}.get(osname, "sudo apt install ffmpeg"))
    check("LaTeX (latex)", shutil.which("latex"),
          {"Darwin": "brew install --cask mactex-no-gui", "Windows": "winget install MiKTeX.MiKTeX (при первом рендере разрешить догрузку пакетов)"}.get(osname, "sudo apt install texlive texlive-latex-extra texlive-lang-cyrillic cm-super"))
    check("dvisvgm", shutil.which("dvisvgm"), "идёт вместе с MacTeX/MiKTeX; на Linux: sudo apt install dvisvgm")
    try:
        import manimpango
        fonts = set(manimpango.list_fonts())
        check("шрифт Inter / Inter Display", {"Inter", "Inter Display"} & fonts, "скачать Inter: https://rsms.me/inter/ и установить все файлы .ttf")
    except Exception as e:
        check("список шрифтов", False, str(e))
    key = os.environ.get("ELEVENLABS_API_KEY") or os.environ.get("ELEVEN_API_KEY")
    check("ключ ElevenLabs в переменной ELEVENLABS_API_KEY", key, "export ELEVENLABS_API_KEY=… (вставляете сами, в git не попадает)")
    for lang in ("ru", "kk"):
        check(f"голос {lang}: TTS_VOICE_{lang.upper()}", os.environ.get(f"TTS_VOICE_{lang.upper()}"), "выбираем голос вечером через ElevenLabs MCP, затем export TTS_VOICE_" + lang.upper() + "=<voice_id>")
    if key:
        sys.path.insert(0, str(HERE))
        os.environ.setdefault("TTS", "elevenlabs")
        import tts
        try:
            used, lim = tts.quota()
            check(f"ElevenLabs отвечает: осталось {lim - used:,} кредитов из {lim:,}", True)
        except Exception as e:
            check("ElevenLabs отвечает", False, f"ключ не подошёл или нет сети: {e}")
    # тест: кириллица в формулах и короткий рендер
    if shutil.which("latex"):
        tmp = Path(tempfile.mkdtemp())
        scene = tmp / "t.py"
        scene.write_text("from manim import *\nimport sys\nsys.path.insert(0, %r)\nimport lesson\n"
                         "class T(Scene):\n    def construct(self):\n        self.play(Write(lesson.M(r'v = 5\\ \\text{м/с}')), FadeIn(lesson.rich('Жылдамдық $v$ тұрақты')))\n" % str(HERE))
        r = subprocess.run(["manim", "-ql", "--media_dir", str(tmp), str(scene), "T"], capture_output=True, text=True)
        check("тестовый рендер (формула с кириллицей + казахский текст)", r.returncode == 0,
              "\n      ".join((r.stdout + r.stderr).strip().splitlines()[-8:]))
    print("\nВсё готово ✓" if ok_all else "\nЕсть что исправить ✗ — см. стрелки выше")


if __name__ == "__main__":
    main()
