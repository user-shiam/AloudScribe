"""Transcribes one file and prints one JSON object per line: status, segments, done or error."""
import json
import os
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
MODELS = HERE / "models"
os.environ["HF_HUB_DISABLE_SYMLINKS_WARNING"] = "1"
os.environ["HF_HUB_DISABLE_TELEMETRY"] = "1"
sys.stdout.reconfigure(encoding="utf-8")
# Whisper tidies speech unless it is shown an example that keeps the hesitations.
FILLERS = "Um, so, uh, I was, I was thinking, like, hmm, you know, uh, okay."


def emit(kind, **data):
    print(json.dumps({"type": kind, **data}, ensure_ascii=False), flush=True)


def load(name):
    from faster_whisper import BatchedInferencePipeline, WhisperModel

    options = dict(device="cpu", compute_type="int8", download_root=str(MODELS),
                   cpu_threads=max(1, (os.cpu_count() or 4) // 2))
    try:
        return BatchedInferencePipeline(WhisperModel(name, local_files_only=True, **options))
    except Exception:
        emit("status", text="Downloading the speech model. This happens once and can take a few minutes.")
        return BatchedInferencePipeline(WhisperModel(name, **options))


def lines(words):
    """Splits timed words into short lines: at sentence ends, at pauses, or when a line gets long."""
    line = []
    for word in words:
        if line:
            length = line[-1].end - line[0].start
            ended = line[-1].word.rstrip().endswith((".", "?", "!")) and length > 1.5
            if ended or word.start - line[-1].end > 0.8 or length > 9:
                yield line
                line = []
        line.append(word)
    if line:
        yield line


def main():
    media, name, words, fillers = sys.argv[1], sys.argv[2], sys.argv[3], sys.argv[4] == "1"
    emit("status", text="Loading the speech model")
    try:
        model = load(name)
    except Exception as error:
        print(error, file=sys.stderr)
        return emit("error", text="The speech model could not be loaded. The first use needs an internet connection.")
    emit("status", text="Listening to the recording")
    try:
        segments, info = model.transcribe(
            media, language="en", vad_filter=True, beam_size=5, batch_size=2, word_timestamps=True,
            # Cut the recording at pauses. Fixed 30-second cuts made phrases repeat or go missing.
            vad_parameters=dict(min_silence_duration_ms=500, max_speech_duration_s=25),
            hotwords=words or None, initial_prompt=FILLERS if fillers else None,
        )
        emit("info", duration=info.duration)
        for s in segments:
            for line in lines(s.words or []):
                text = "".join(w.word for w in line).strip()
                if text:
                    emit("segment", start=round(line[0].start, 2), end=round(line[-1].end, 2), text=text)
    except Exception as error:
        print(error, file=sys.stderr)
        return emit("error", text="No sound could be read from this file. It may be damaged or have no audio.")
    emit("done")


main()
