# B-roll kesici

A small local tool for pulling B-roll clips out of long camera recordings and filing them into a categorized library — without re-encoding.

Long vlog or action-camera recordings often hide a handful of usable shots. This tool lets you scrub through the footage, mark the good moments, tag them, and export each one as a separate clip straight into the right folder. Clips are cut with stream copy, so quality is identical to the original and a 4K clip is written in a fraction of a second.

The interface is in Turkish.

## Features

- **Lossless cuts.** `ffmpeg -c copy`: no re-encoding, no quality loss, original codec and resolution.
- **Exact start points.** The timeline shows the keyframes (the only frames a lossless cut can start on). Start points snap to them, so a clip begins exactly where you see it. Keyframes are read directly from the MP4 index, which takes milliseconds even for very large files.
- **Zoomable timeline** (`Cmd` + scroll, like most editors) with a time ruler, a thumbnail strip that lines up with the keyframes when zoomed in, draggable segment edges and keyboard-driven marking (`I` / `O`).
- **Categorized library.** Category and sub-category (required) become folders; optional tags (mood, shot type, motion, light) and the date go into the file name, so a search for `yakin` or `gece` finds every matching clip across the library:
  `Çalışma/Kod çalışması/odakli_yakin_2026-11-20_01.mp4`
- **Large files are fine.** Nothing is uploaded or copied; the browser streams only the part you are watching via HTTP range requests.
- **DJI-friendly.** Uses the low-resolution `.LRF` proxy for smooth playback when it exists, reads the recording date from DJI file names, and keeps DJI metadata/timecode/cover tracks out of the exported clips.
- **Progress tracking.** Source videos you have already cut are marked in the file list.
- Falls back to generating a 720p preview copy if the browser cannot play a file.

## Requirements

- macOS (tested on Apple Silicon)
- Python 3.8+ (standard library only, nothing to install)
- `ffmpeg` and `ffprobe` — `brew install ffmpeg`
- Chrome or Safari (both play HEVC on macOS)

## Usage

```sh
git clone https://github.com/mirzakinn/broll-kesici.git
cd broll-kesici
python3 server.py --open
```

Or double-click `baslat.command` in Finder. The app runs at `http://127.0.0.1:8765` and only listens on your own machine.

1. Click **Klasör seç** at the top and pick the library folder (or type a path and press **Kaydet**). It is remembered; a note next to it says whether the folder is reachable.
2. Pick a video from the file browser on the left.
3. Press **Başlangıç** (`I`) where a good moment starts and **Bitiş** (`O`) where it ends. A guide under the timeline tells you the next step. Repeat.
4. Choose a category, sub-category and any optional tags on the right.
5. Click **Kes ve kaydet** (cut and save).

### Shortcuts

| Key | Action |
|---|---|
| `Space` | Play / pause. After clicking a clip, plays only that clip and stops at its end; click an empty part of the timeline to go back to the raw video |
| `J` `K` `L` | Slower or back 5 s / pause / faster (up to 8×) |
| `←` `→` | Seek 1 s (`Shift`: 5 s) |
| `,` `.` | Step one frame |
| `I` / `O` | Mark start / end, also available as buttons under the timeline (start snaps back to the previous keyframe, never forward) |
| `Shift`+`I` / `O` | Move the selected segment's start / end here |
| `P` | Play the selected segment |
| `↑` `↓` | Previous / next segment |
| `⌫` | Delete the selected segment |
| `+` `-` `0` | Zoom timeline in / out / fit |
| `Cmd` + scroll / pinch | Zoom the timeline around the cursor |
| Scroll | Pan the timeline |

## Customizing categories

Categories and tags live in [`taxonomy.py`](taxonomy.py). Edit the lists and restart the server.

## How it works

- `server.py` is a small threaded HTTP server (standard library). It serves the UI, streams video with range requests, reads keyframes from the MP4 `stss`/`stts`/`ctts`/`elst` tables, renders thumbnails with ffmpeg and runs the cuts.
- `static/` holds the single-page UI (plain HTML, CSS and JavaScript, no build step).
- Settings and the list of processed videos are stored in `data/` (git-ignored). Unsaved segment lists are kept in the browser's local storage, so a page reload does not lose them.

A cut is essentially:

```sh
ffmpeg -ss <start> -i source.mp4 -t <duration> -map 0:v:0 -map 0:a:0? -c copy \
       -map_metadata 0 -write_tmcd 0 -avoid_negative_ts make_zero clip.mp4
```
