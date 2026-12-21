# Listen to a script locally

An optional English-language read-through for the [screenplay workflow](../../docs/screenplays.md). The desktop's **Table read** gives you written notes. This separate command turns a Quillgon Final Draft export into a listening copy with stock synthetic voices. It uses your own computer and needs no API key.

The full track narrates the action and headings. The second track plays just the dialogue, with short gaps for replies. The player links each line to its recording and can hide the cues. Both tracks are timed from the actual audio samples. Voice speed, the silence between turns, overlaps and physical business affect the playing time of a scene. A filmed scene can take a very different amount of time.

## Setup

Use Python 3.12 and FFmpeg with libmp3lame. Start in the source repository. Put your film, local model files and renders outside it. These examples use a POSIX shell.

```sh
python3 -m venv ../reading-env
. ../reading-env/bin/activate
python -m pip install kokoro-onnx==0.6.1
```

Download [kokoro-v1.0.onnx](https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/kokoro-v1.0.onnx) and [voices-v1.0.bin](https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/voices-v1.0.bin) to a sibling directory called `speech`. These are about 354 MB together. The package and models are third-party software. Check the [engine](https://github.com/thewh1teagle/kokoro-onnx), [model card](https://huggingface.co/hexgrad/Kokoro-82M) and [voice notes](https://huggingface.co/hexgrad/Kokoro-82M/blob/main/VOICES.md) for details. The utility downloads nothing.

## Cast and listen

Export **Final Draft** from a screenplay project. Run the first command to list its speakers. Review the JSON before synthesising. Voices are assigned in order of appearance and repeat after twelve characters. Adjust the voice and speed for each part. The command makes no inference about age, identity or accent.

```sh
python scripts/reading/render.py ../my-film/export/Last-Bus.fdx --list > ../cast.json
python scripts/reading/render.py ../my-film/export/Last-Bus.fdx \
  --cast ../cast.json --title "Last Bus" --out ../reading-one \
  --model ../speech/kokoro-v1.0.onnx --voices ../speech/voices-v1.0.bin
```

Open `index.html` in the output folder. Keep the audio files next to it. Choose a scene or select a line to start playing. Switch to **Dialogue only** to hear the responses without a narrator. A silent scene is available only on **Full script**. The player stays on the nearest available turn when changing tracks. If a browser blocks local audio, play the MP3s directly. `Captions.vtt` follows the full track.

### Options

* The key `@reader` chooses the narrator. Suffixes such as `(O.S.)` share a voice with the on-screen character. Parentheticals appear with the cue on screen. A stock voice does not act them out.
* Supply one voice name, or blend stock voices in equal parts with `+`. Use voices of the same accent. English names beginning with `b` use British pronunciation, others use American pronunciation. `speed` ranges from 0.5 to 2.
* In `pronounce`, map whole words or phrases to spoken equivalents. Matching ignores case. Try this for place names or a countdown. In `hold`, use exact full paragraphs, including punctuation, to set a pause in seconds after every match, up to 15. A hold on an intervening action is also heard on the dialogue track. The longest intervening hold applies. The end of each track has a fixed tail of one second. A pause never changes a printed page.
* A cast file can override just the entries that matter.

```json
{
  "cast": {
    "@reader": { "voice": "af_heart", "speed": 1.08 },
    "DRIVER": { "voice": "am_michael+am_fenrir", "speed": 0.97 }
  },
  "pronounce": { "01:00": "one minute", "00:12": "twelve seconds" },
  "hold": { "The driver waits.": 0.9 }
}
```

* Every render needs a fresh `--out` folder. Use `--cache ../my-private-clips` to reuse matching audio after edits. Otherwise the temporary clips are discarded. Keep the cache private. It contains speech from the manuscript. `--jobs 2` can help with long scripts. Each worker loads the model into memory, up to four workers.
* Check rushed single words, names, amounts, acronyms, jokes and interruptions by ear. The script accepts the FDX subset exported by Quillgon. It cannot reconstruct production-specific Final Draft markup.

For a check without speech dependencies, run `python3 -B scripts/reading/test_render.py`. It covers roles, timecodes, silence, captions and safe display of script text.
