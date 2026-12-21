"""Render a private, English-language timing read from a Quillgon FDX.

No web services. Model and voice data are supplied by the caller.
Run with --list to see the roles without installing any speech dependencies.
"""

import argparse
from concurrent.futures import ProcessPoolExecutor
import hashlib
import json
from pathlib import Path
import re
import shutil
import subprocess
from tempfile import TemporaryDirectory
import xml.etree.ElementTree as ET

RATE = 24000
NARRATOR = "@reader"
POOL = ("am_michael", "af_bella", "am_fenrir", "af_kore", "am_puck", "af_sarah",
        "am_onyx", "af_aoede", "am_eric", "af_river", "am_echo", "af_nova")


def paragraphs(file):
    content = ET.parse(file).find("Content")
    if content is None or not len(content):
        raise ValueError("Missing script body. Use the FDX export from Quillgon.")
    parts = []
    scene, cue, aside = 0, "", ""
    for el in content:
        kind = el.get("Type")
        text = "".join(e.text or "" for e in el.findall("Text")).strip()
        if el.tag != "Paragraph" or kind not in {
            "Scene Heading", "Character", "Dialogue", "Parenthetical", "Action", "Transition"
        }:
            raise ValueError(f"Unexpected {el.tag} of type {kind}. Use a Quillgon FDX.")
        if not text:
            continue
        if kind == "Character":
            cue, aside = text, ""
            continue
        if kind == "Parenthetical":
            aside = " ".join([aside, text]).strip()
            continue
        if kind == "Scene Heading":
            scene += 1
        if kind != "Dialogue":
            cue, aside = "", ""
        elif not cue:
            raise ValueError("Dialogue without a character cue")
        if not scene:
            raise ValueError("The first scene needs a heading")
        role = re.sub(r"(?:\s*\([^()]*\))+\s*$", "", cue).strip() or cue
        parts.append(dict(kind=kind, scene=scene, cue=cue, role=role, aside=aside, text=text))
        aside = ""
    if not parts:
        raise ValueError("No spoken or narrated paragraphs")
    return parts


def defaults(parts):
    roles = list(dict.fromkeys(p["role"] for p in parts if p["role"]))
    return {"cast": {
        NARRATOR: {"voice": "af_heart", "speed": 1.09},
        **{role: {"voice": POOL[i % len(POOL)], "speed": 1.0} for i, role in enumerate(roles)}
    }, "pronounce": {}, "hold": {}}


def clock(m):
    hour, minute = m.group(1, 2)
    return hour + ("" if minute == "00" else " oh " + minute[1] if minute[0] == "0" else " " + minute)


def spoken(part, pronounce):
    """Change pronunciation only. The visible text always comes from the script."""
    text = part["text"]
    if part["kind"] == "Scene Heading":
        text = re.sub(r"^(?:INT\./EXT\.|EXT\./INT\.|I/E\.)\s*", "Inside and outside, ", text)
        text = re.sub(r"^EXT\.\s*", "Outside, ", text)
        text = re.sub(r"^INT\.\s*", "Inside, ", text)
        text = text.replace(" - ", ", ").rstrip(".") + "."
    for original, replacement in pronounce.items():
        text = re.sub(r"(?<!\w)" + re.escape(original) + r"(?!\w)", lambda _: replacement, text, flags=re.I)
    text = re.sub(r"\$(\d+(?:,\d{3})*)(?:\.00)?\b(?!\.\d)", lambda m: m[1] + (" dollar" if m[1] == "1" else " dollars"), text)
    text = re.sub(r"\b(\d{1,2}):(\d{2})\b", clock, text)
    text = re.sub(r"\b[A-Z]{2,}\b", lambda m: m[0] if m[0] in {
        "AM", "PM", "TV", "ID", "CD", "DNA", "FBI", "USB", "GPS", "DVD", "OK"
    } else m[0].lower(), text)
    return text.replace("—", ", ").replace("--", ", ").replace("’", "'").strip()


def profile(part, config):
    role = part["role"] or NARRATOR
    spec = config["cast"][role]
    voice, speed = spec["voice"], float(spec.get("speed", 1))
    if not isinstance(voice, str) or not voice or not .5 <= speed <= 2:
        raise ValueError(f"Bad voice or speed for {role}")
    return spoken(part, config.get("pronounce", {})), voice, speed


def init_worker(model_path, voices_path):
    global engine
    import onnxruntime as rt
    rt.disable_telemetry_events()
    from kokoro_onnx import Kokoro
    options = rt.SessionOptions()
    options.inter_op_num_threads = 1
    options.intra_op_num_threads = 1
    session = rt.InferenceSession(model_path, sess_options=options, providers=["CPUExecutionProvider"])
    engine = Kokoro.from_session(session, voices_path)


def render(task):
    import numpy as np
    file, (text, voice, speed) = task
    style = np.mean([engine.get_voice_style(v) for v in voice.split("+")], axis=0)
    lang = "en-gb" if voice.startswith("b") else "en-us"
    samples, hz = engine.create(text, voice=style, lang=lang, speed=speed)
    if hz != RATE or samples.size < RATE // 20 or not np.isfinite(samples).all():
        raise ValueError("Invalid speech output. Check the pronunciation.")
    level = float(np.mean(samples ** 2)) ** .5
    if level < .002:
        raise ValueError("Silent speech output. Check the pronunciation.")
    ramp = np.linspace(0, 1, int(.005 * RATE))
    samples[:len(ramp)] *= ramp
    samples[-len(ramp):] *= ramp[::-1]
    samples *= min(2.5, .108 / level)
    # Soften isolated peaks before combining clips.
    audio = (np.tanh(samples) * 31900).astype("<i2")
    pending = file.with_suffix(".partial")
    pending.write_bytes(audio.tobytes())
    pending.replace(file)


def synthesize(parts, args, config):
    cache = args.cache.resolve()
    cache.mkdir(parents=True, exist_ok=True)
    hashes = []
    for path in (args.model, args.voices):
        with path.open("rb") as f:
            hashes.append(hashlib.file_digest(f, "sha256").hexdigest())
    files, tasks = [], {}
    for p in parts:
        spec = profile(p, config)
        fingerprint = json.dumps(["reading-1", hashes, spec]).encode()
        file = cache / (hashlib.sha256(fingerprint).hexdigest() + ".pcm")
        files.append(file)
        if not file.exists():
            if re.search(r"\w", spec[0]):
                tasks[file] = spec
            else:
                # An ellipsis can be a deliberate silent answer.
                file.write_bytes(bytes(RATE))
    if tasks:
        with ProcessPoolExecutor(args.jobs, initializer=init_worker,
                                 initargs=(str(args.model), str(args.voices))) as pool:
            print(f"Making {len(tasks)} clips for {len(parts)} paragraphs", flush=True)
            for i, _ in enumerate(pool.map(render, tasks.items()), 1):
                if i % 50 == 0 or i == len(tasks):
                    print(f"{i} / {len(tasks)}", flush=True)
    return files


def gap(previous, part):
    if previous is None:
        return .38
    if part["scene"] != previous["scene"]:
        return max(1.08, previous.get("hold", 0))
    if previous.get("hold") is not None:
        return previous["hold"]
    if previous["text"].endswith(("--", "—")):
        return .025
    if previous["kind"] == "Scene Heading":
        return .40
    if previous["role"] and part["role"] and previous["role"] != part["role"]:
        return .19 if not part["aside"] else .36
    return .27


def track(parts, files, dialogue=False):
    """Sample indices are the clock. Include the silence at changes of scene."""
    n, prev, hold = 0, None, 0
    key = "speech" if dialogue else "at"
    for part, file in zip(parts, files, strict=True):
        if dialogue and not part["role"]:
            hold = max(hold, part.get("hold", 0))
            continue
        quiet = round(RATE * max(hold, gap(prev, part)))
        hold = 0
        n += quiet
        audio = file.read_bytes()
        if not audio or len(audio) % 2:
            raise ValueError(f"Invalid audio cache entry {file.name}")
        part[key] = round(n / RATE, 4)
        part["duration"] = round(len(audio) / 2 / RATE, 4)
        yield bytes(quiet * 2)
        yield audio
        n += len(audio) // 2
        prev = part
    yield bytes(RATE * 2)


def mp3(path, title, buffers):
    command = ["ffmpeg", "-v", "error", "-nostdin", "-n", "-f", "s16le", "-ac", "1", "-ar",
               str(RATE), "-i", "pipe:0", "-metadata", "title=" + title,
               "-metadata", "artist=Quillgon · synthetic table read",
               "-codec:a", "libmp3lame", "-b:a", "80k", str(path)]
    with subprocess.Popen(command, stdin=subprocess.PIPE) as process:
        for buf in buffers:
            process.stdin.write(buf)
        process.stdin.close()
        if process.wait():
            raise RuntimeError("MP3 encoding failed")


def timestamp(seconds):
    minutes, ms = divmod(round(seconds * 1000), 60000)
    return f"{minutes//60:02d}:{minutes%60:02d}:{ms/1000:06.3f}"


def captions(parts):
    from html import escape
    yield "WEBVTT\n\n"
    for p in parts:
        yield timestamp(p["at"]) + " --> " + timestamp(p["at"] + p["duration"]) + "\n"
        labels = [p["cue"], p["aside"], p["text"]]
        yield "\n".join(escape(" ".join(s.split())) for s in labels if s) + "\n\n"


def player(title, parts):
    template = Path(__file__).with_name("player.html").read_text(encoding="utf-8")
    data = json.dumps({"title": title, "parts": parts}, separators=(",", ":"))
    return template.replace("/*READING*/null", data.replace("<", r"\u003c"))


def publish(parts, files, title, destination):
    destination.parent.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(dir=destination.parent) as tmp:
        out = Path(tmp)
        mp3(out / "Table-read.mp3", title, track(parts, files))
        if any(p["role"] for p in parts):
            mp3(out / "Dialogue.mp3", title + " · Dialogue", track(parts, files, True))
        (out / "Captions.vtt").write_text("".join(captions(parts)), encoding="utf-8")
        (out / "index.html").write_text(player(title, parts), encoding="utf-8")
        out.rename(destination)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("file", type=Path)
    parser.add_argument("--list", action="store_true", help="Print a starting cast in JSON and exit")
    parser.add_argument("--cast", type=Path, help="JSON, as provided by --list")
    parser.add_argument("--out", type=Path, help="New output directory for the MP3s and script player")
    parser.add_argument("--model", type=Path, default=Path("kokoro-v1.0.onnx"))
    parser.add_argument("--voices", type=Path, default=Path("voices-v1.0.bin"))
    parser.add_argument("--cache", type=Path, help="Local audio cache for repeated runs")
    parser.add_argument("--title")
    parser.add_argument("--jobs", type=int, choices=range(1, 5), default=1)
    args = parser.parse_args()
    parts = paragraphs(args.file)
    config = defaults(parts)
    if args.list:
        print(json.dumps(config, indent=2, ensure_ascii=False))
        return
    if args.cast:
        override = json.loads(args.cast.read_text(encoding="utf-8"))
        config["cast"].update(override.get("cast", {}))
        config["pronounce"].update(override.get("pronounce", {}))
        for p in parts:
            if p["text"] in override.get("hold", {}):
                pause = float(override["hold"][p["text"]])
                if not 0 <= pause <= 15:
                    parser.error("A pause must be between 0 and 15 seconds")
                p["hold"] = pause
    if not args.out or args.out.exists():
        parser.error("Choose a new directory with --out")
    if not shutil.which("ffmpeg"):
        parser.error("Install FFmpeg with libmp3lame first")
    title = args.title or args.file.stem.replace("-", " ")
    with TemporaryDirectory() as tmp:
        args.cache = args.cache or Path(tmp)
        files = synthesize(parts, args, config)
        publish(parts, files, title, args.out)
    print(f"{len(parts)} paragraphs. Open {args.out / 'index.html'}")


if __name__ == "__main__":
    main()
