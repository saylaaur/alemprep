"""Озвучка фраз урока. Провайдер — переменная TTS: none | azure | elevenlabs.
Каждая фраза → content-studio/engine/cache/tts/<hash>.mp3 (повторно не генерируется).
none: аудио нет, длительность оценивается по длине текста (для черновиков без затрат).

Запуск заранее, до рендера:  python3 content-studio/engine/tts.py <storyboard.json> [ru|kk]
Ключи — только в переменных окружения (AZURE_SPEECH_KEY, AZURE_SPEECH_REGION, ELEVEN_API_KEY), в git их нет."""
import hashlib
import json
import os
import subprocess
import sys
import urllib.error
import urllib.request
from pathlib import Path

CACHE = Path(__file__).parent / "cache" / "tts"
VOICES = {  # можно переопределить: TTS_VOICE_RU / TTS_VOICE_KK
    "azure": {"ru": "ru-RU-DmitryNeural", "kk": "kk-KZ-DauletNeural"},
    # выбрано по пробе 10.12.2026: ru — «Mark — Clear & Calm Explainer», kk — «Bauyrzhan»
    "elevenlabs": {"ru": "n2iz50VefFBYQi0TnddP", "kk": "vY2S8PHajlkrBS0F2Mpt"},
}
CHARS_PER_SEC = {"ru": 13.5, "kk": 15.5}  # замер на пробе 10.12.2026 (Mark flash v2.5, Bauyrzhan v3)
# ElevenLabs: казахский есть только в v3; русский — в дешёвом Flash v2.5 (0,5 кредита за символ)
ELEVEN_MODELS = {"ru": "eleven_flash_v2_5", "kk": "eleven_v3"}
CREDITS_PER_CHAR = {"eleven_flash_v2_5": 0.5, "eleven_turbo_v2_5": 0.5, "eleven_multilingual_v2": 1.0, "eleven_v3": 1.0}


def eleven_key() -> str:
    return os.environ.get("ELEVENLABS_API_KEY") or os.environ.get("ELEVEN_API_KEY", "")


def model(lang: str) -> str:
    if provider() != "elevenlabs":
        return provider()
    return os.environ.get(f"ELEVEN_MODEL_{lang.upper()}") or os.environ.get("ELEVEN_MODEL") or ELEVEN_MODELS[lang]


def credits(text: str, lang: str) -> float:
    return len(text) * CREDITS_PER_CHAR.get(model(lang), 1.0) if provider() == "elevenlabs" else 0.0


def provider() -> str:
    return os.environ.get("TTS", "none")


def voice(lang: str) -> str:
    return os.environ.get(f"TTS_VOICE_{lang.upper()}") or VOICES.get(provider(), {}).get(lang, "")


def key(text: str, lang: str) -> str:
    return hashlib.sha1(f"{provider()}|{model(lang)}|{voice(lang)}|{lang}|{text}".encode()).hexdigest()[:16]


def path_for(text: str, lang: str) -> Path:
    return CACHE / f"{key(text, lang)}.mp3"


def duration(p: Path) -> float:
    out = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(p)], capture_output=True, text=True)
    return float(out.stdout.strip())


def estimate(text: str, lang: str) -> float:
    return max(1.2, len(text) / CHARS_PER_SEC[lang] + 0.3)


def clip(text: str, lang: str):
    """(путь к mp3 или None, длительность в секундах)."""
    p = path_for(text, lang)
    if provider() != "none" and p.exists():
        return p, duration(p) + 0.25
    return None, estimate(text, lang)


def _ssml(text: str, lang: str) -> bytes:
    loc = {"ru": "ru-RU", "kk": "kk-KZ"}[lang]
    esc = text.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
    return (f"<speak version='1.0' xml:lang='{loc}'><voice name='{voice(lang)}'>"
            f"<prosody rate='0%'>{esc}</prosody></voice></speak>").encode()


def synth(text: str, lang: str) -> Path:
    p = path_for(text, lang)
    if p.exists():
        return p
    CACHE.mkdir(parents=True, exist_ok=True)
    if provider() == "azure":
        region, k = os.environ["AZURE_SPEECH_REGION"], os.environ["AZURE_SPEECH_KEY"]
        req = urllib.request.Request(f"https://{region}.tts.speech.microsoft.com/cognitiveservices/v1", data=_ssml(text, lang), headers={
            "Ocp-Apim-Subscription-Key": k, "Content-Type": "application/ssml+xml",
            "X-Microsoft-OutputFormat": "audio-24khz-96kbitrate-mono-mp3", "User-Agent": "alemprep"})
    elif provider() == "elevenlabs":
        if not voice(lang):
            raise SystemExit(f"нет голоса: задайте TTS_VOICE_{lang.upper()}=<voice_id> (выбрать — через ElevenLabs MCP или сайт)")
        payload = {"text": text, "model_id": model(lang), "language_code": lang,
                   "voice_settings": {"stability": 0.5, "similarity_boost": 0.75}}
        req = urllib.request.Request(f"https://api.elevenlabs.io/v1/text-to-speech/{voice(lang)}?output_format=mp3_44100_128", data=json.dumps(payload).encode(),
                                     headers={"xi-api-key": eleven_key(), "Content-Type": "application/json"})
    else:
        raise SystemExit("TTS=none: озвучка не нужна")
    try:
        with urllib.request.urlopen(req, timeout=120) as r:
            p.write_bytes(r.read())
    except urllib.error.HTTPError as e:
        raise SystemExit(f"TTS {provider()} {e.code}: {e.read()[:300].decode(errors='ignore')}")
    return p


def quota():
    """Остаток кредитов ElevenLabs: (использовано, лимит)."""
    req = urllib.request.Request("https://api.elevenlabs.io/v1/user/subscription", headers={"xi-api-key": eleven_key()})
    with urllib.request.urlopen(req, timeout=30) as r:
        d = json.load(r)
    return d.get("character_count", 0), d.get("character_limit", 0)


def lines(sb: dict, lang: str):
    for sc in sb["scenes"]:
        for b in sc.get("beats", []):
            s = b.get("say")
            if s:
                yield s[lang] if isinstance(s, dict) else s


def stats(sb: dict, langs) -> dict:
    """Сколько символов и кредитов уйдёт на урок и сколько уже озвучено (в кэше)."""
    out = {}
    for lang in langs:
        ls = list(lines(sb, lang))
        chars = sum(len(t) for t in ls)
        cached = sum(1 for t in ls if path_for(t, lang).exists())
        new_cr = sum(credits(t, lang) for t in ls if not path_for(t, lang).exists())
        out[lang] = {"lines": len(ls), "chars": chars, "voiced": cached, "credits_left_to_spend": round(new_cr), "model": model(lang)}
    return out


if __name__ == "__main__":
    import argparse
    ap = argparse.ArgumentParser(description="Озвучка сценария (или только подсчёт)")
    ap.add_argument("storyboard", nargs="?")
    ap.add_argument("langs", nargs="*")
    ap.add_argument("--dry", action="store_true", help="только посчитать символы и кредиты")
    ap.add_argument("--quota", action="store_true", help="показать остаток кредитов ElevenLabs")
    a = ap.parse_args()
    if a.quota:
        used, lim = quota()
        print(f"ElevenLabs: использовано {used:,} из {lim:,} кредитов, осталось {lim - used:,}")
        raise SystemExit
    sb = json.load(open(a.storyboard))
    langs = a.langs or ["ru", "kk"]
    st = stats(sb, langs)
    for lang, v in st.items():
        print(f"{sb['id']}.{lang}: {v['lines']} фраз, {v['chars']} символов, модель {v['model']}, к оплате ~{v['credits_left_to_spend']} кредитов")
    if not a.dry and provider() != "none":
        for lang in langs:
            for t in lines(sb, lang):
                synth(t, lang)
        print("озвучено")
