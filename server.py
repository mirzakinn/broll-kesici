#!/usr/bin/env python3
"""B-roll cutter: local server.

Standard library + ffmpeg/ffprobe only. Binds to 127.0.0.1.
Videos are never uploaded or copied; the browser reads them with HTTP Range requests.
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import mimetypes
import os
import re
import shutil
import struct
import subprocess
import sys
import threading
import webbrowser
from collections import OrderedDict
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

import taxonomy

ROOT = Path(__file__).resolve().parent
STATIC = ROOT / "static"
DATA = ROOT / "data"
CONFIG_FILE = DATA / "config.json"
STATE_FILE = DATA / "state.json"

VIDEO_EXT = {".mp4", ".mov", ".m4v"}
DJI_NAME = re.compile(r"DJI_(\d{4})(\d{2})(\d{2})\d{6}")
DATE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
# only these are stored in data/config.json; categories always come from taxonomy.py
SAVED_KEYS = ("broll_root", "last_dir", "proxy_dir")

DEFAULT_CONFIG = {
    "broll_root": "",
    "last_dir": str(Path.home() / "Desktop"),
    "proxy_dir": str(Path.home() / "Library" / "Caches" / "broll-kesici"),
    "categories": taxonomy.CATEGORIES,
    "axes": taxonomy.AXES,
}
VERSION = 4  # bump when the API changes; the page refuses to run against an older server

_lock = threading.Lock()
_export_lock = threading.Lock()  # one export at a time; also awaited before exiting
_proxy_procs: set[subprocess.Popen] = set()
_proxy_jobs: dict[str, dict] = {}
_thumb_cache: OrderedDict[tuple, bytes] = OrderedDict()
_thumb_sem = threading.Semaphore(4)
_kf_cache: dict[tuple, list[float]] = {}


# ---------- config and state ----------

def _read_json(path: Path, default):
    try:
        return json.loads(path.read_text("utf-8"))
    except (OSError, ValueError):
        return default


def _write_json(path: Path, data) -> None:
    DATA.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2), "utf-8")
    tmp.replace(path)


def load_config() -> dict:
    cfg = dict(DEFAULT_CONFIG)
    saved = _read_json(CONFIG_FILE, {})
    cfg.update({k: v for k, v in saved.items() if k in SAVED_KEYS})
    return cfg


def save_config(update: dict) -> dict:
    with _lock:
        cfg = load_config()
        for key in ("broll_root", "last_dir", "proxy_dir"):
            if isinstance(update.get(key), str):
                cfg[key] = os.path.expanduser(update[key].strip())
        _write_json(CONFIG_FILE, {k: cfg[k] for k in SAVED_KEYS})
        return cfg


def public_config() -> dict:
    """Config for the page, plus whether the library folder is reachable right now."""
    cfg = load_config()
    root = cfg["broll_root"]
    return {
        **cfg,
        "version": VERSION,
        "instance": os.environ.get("BROLL_INSTANCE"),  # lets the Mac app recognise its own server
        "broll_root_exists": bool(root) and os.path.isdir(root),
        "broll_root_parent_ok": bool(root) and os.path.isdir(os.path.dirname(root.rstrip("/")) or "/"),
    }


def pick_folder() -> dict:
    """Native macOS folder picker (osascript). Blocks until the user chooses or cancels."""
    root = load_config()["broll_root"]
    start = root if root and os.path.isdir(root) else "/Volumes"
    start = start.replace("\\", "\\\\").replace('"', '\\"')
    out = subprocess.run(
        ["osascript",
         "-e", "activate",
         "-e", f'set p to choose folder with prompt "B-roll kliplerinin kaydedileceği klasörü seç" '
               f'default location (POSIX file "{start}")',
         "-e", "POSIX path of p"],
        capture_output=True, text=True, timeout=900,
    )
    if out.returncode != 0:
        if "-128" in out.stderr:  # user pressed Cancel
            return {**public_config(), "cancelled": True}
        raise RuntimeError(out.stderr.strip() or "klasör seçilemedi")
    path = out.stdout.strip()
    if len(path) > 1:
        path = path.rstrip("/")
    save_config({"broll_root": path})
    return public_config()


def load_state() -> dict:
    return _read_json(STATE_FILE, {"done": {}})


def mark_done(src: str, files: list[str]) -> None:
    with _lock:
        st = load_state()
        entry = st["done"].setdefault(src, {"clips": []})
        entry["clips"].extend(files)
        entry["at"] = dt.datetime.now().isoformat(timespec="seconds")
        _write_json(STATE_FILE, st)


# ---------- video info ----------

def ffprobe(path: str) -> dict:
    out = subprocess.run(
        ["ffprobe", "-v", "error", "-show_format", "-show_streams", "-of", "json", path],
        capture_output=True, text=True, timeout=30,
    )
    if out.returncode != 0:
        raise RuntimeError(out.stderr.strip() or "ffprobe çalışmadı")
    return json.loads(out.stdout)


def guess_date(path: str, info: dict | None) -> str:
    # 1) DJI file names carry local time: DJI_20261120190414_...
    m = DJI_NAME.search(os.path.basename(path))
    if m:
        return f"{m.group(1)}-{m.group(2)}-{m.group(3)}"
    # 2) creation_time is UTC; convert to the local day
    tag = ((info or {}).get("format", {}).get("tags", {}) or {}).get("creation_time")
    if tag:
        try:
            t = dt.datetime.fromisoformat(tag.replace("Z", "+00:00"))
            return t.astimezone().date().isoformat()
        except ValueError:
            pass
    # 3) file modification date
    return dt.date.fromtimestamp(os.path.getmtime(path)).isoformat()


def find_lrf(path: str) -> str | None:
    p = Path(path)
    for ext in (".LRF", ".lrf"):
        cand = p.with_suffix(ext)
        if cand.exists():
            return str(cand)
    return None


def proxy_path(path: str) -> Path:
    st = os.stat(path)
    key = f"{Path(path).stem}-{st.st_size}-{int(st.st_mtime)}.mp4"
    return Path(load_config()["proxy_dir"]) / key


def preview_for(path: str) -> tuple[str, str]:
    lrf = find_lrf(path)
    if lrf:
        return lrf, "DJI LRF (düşük çözünürlük)"
    prx = proxy_path(path)
    if prx.exists():
        return str(prx), "önizleme kopyası"
    return path, "orijinal"


def probe(path: str) -> dict:
    info = ffprobe(path)
    streams = info.get("streams", [])
    video = next((s for s in streams if s.get("codec_type") == "video"
                  and s.get("codec_name") not in ("mjpeg", "png")), {})
    num, _, den = (video.get("r_frame_rate") or "30/1").partition("/")
    fps = float(num) / float(den) if float(den or 0) else 30.0
    preview, kind = preview_for(path)
    return {
        "path": path,
        "name": os.path.basename(path),
        "size": int(info.get("format", {}).get("size") or os.path.getsize(path)),
        "duration": float(info.get("format", {}).get("duration") or 0),
        "width": video.get("width"),
        "height": video.get("height"),
        "fps": round(fps, 3),
        "codec": video.get("codec_name"),
        "has_audio": any(s.get("codec_type") == "audio" for s in streams),
        "date": guess_date(path, info),
        "preview": preview,
        "preview_kind": kind,
        "done": load_state()["done"].get(path),
    }


def browse(directory: str) -> dict:
    d = Path(os.path.expanduser(directory or "~")).resolve()
    if not d.is_dir():
        raise FileNotFoundError(f"Klasör yok: {d}")
    done = load_state()["done"]
    dirs, videos = [], []
    for entry in sorted(d.iterdir(), key=lambda e: e.name.lower()):
        if entry.name.startswith("."):  # AppleDouble files on exFAT, hidden files
            continue
        try:
            if entry.is_dir():
                dirs.append(entry.name)
            elif entry.suffix.lower() in VIDEO_EXT:
                videos.append({
                    "name": entry.name,
                    "path": str(entry),
                    "size": entry.stat().st_size,
                    "has_lrf": find_lrf(str(entry)) is not None,
                    "done": len(done.get(str(entry), {}).get("clips", [])),
                })
        except OSError:
            continue
    save_config({"last_dir": str(d)})
    return {"dir": str(d), "parent": str(d.parent) if d.parent != d else None,
            "dirs": dirs, "videos": videos}


# ---------- keyframes: where a lossless cut can start ----------

_CONTAINERS = {b"moov", b"trak", b"mdia", b"minf", b"stbl", b"edts"}


def _boxes(fh, start: int, end: int):
    pos = start
    while pos + 8 <= end:
        fh.seek(pos)
        head = fh.read(16)
        if len(head) < 8:
            return
        size, kind = struct.unpack(">I4s", head[:8])
        hdr = 8
        if size == 1:
            size = struct.unpack(">Q", head[8:16])[0]
            hdr = 16
        elif size == 0:
            size = end - pos
        if size < hdr:
            return
        yield kind, pos + hdr, pos + size
        pos += size


def _find(fh, start, end, path):
    for kind, body, stop in _boxes(fh, start, end):
        if kind == path[0]:
            if len(path) == 1:
                return body, stop
            return _find(fh, body, stop, path[1:])
    return None


def _full(fh, box):
    fh.seek(box[0])
    return fh.read(box[1] - box[0])


def mp4_keyframes(path: str) -> list[float]:
    """Keyframe presentation times from the MP4 sample tables (stss/stts/ctts/elst).

    Reads only the index (moov), never the media data, so it is instant even for 15 GB files.
    """
    size = os.path.getsize(path)
    with open(path, "rb") as fh:
        moov = _find(fh, 0, size, [b"moov"])
        if not moov:
            raise ValueError("no moov box")
        for kind, body, stop in _boxes(fh, *moov):
            if kind != b"trak":
                continue
            hdlr = _find(fh, body, stop, [b"mdia", b"hdlr"])
            if not hdlr or _full(fh, hdlr)[8:12] != b"vide":
                continue
            stbl = _find(fh, body, stop, [b"mdia", b"minf", b"stbl"])
            stsd = _find(fh, *stbl, [b"stsd"])
            fmt = _full(fh, stsd)[12:16] if stsd else b""
            if fmt in (b"jpeg", b"mjpa", b"mjpb"):  # DJI cover image track
                continue
            mdhd = _full(fh, _find(fh, body, stop, [b"mdia", b"mdhd"]))
            scale = struct.unpack(">I", mdhd[20:24] if mdhd[0] == 1 else mdhd[12:16])[0]
            # decode times
            stts = _full(fh, _find(fh, *stbl, [b"stts"]))
            dts, t = [], 0
            for i in range(struct.unpack(">I", stts[4:8])[0]):
                count, delta = struct.unpack(">II", stts[8 + i * 8: 16 + i * 8])
                for _ in range(count):
                    dts.append(t)
                    t += delta
            # composition offsets (B-frames)
            ctts_box = _find(fh, *stbl, [b"ctts"])
            offs = [0] * len(dts)
            if ctts_box:
                ctts = _full(fh, ctts_box)
                version = ctts[0]
                n, k = struct.unpack(">I", ctts[4:8])[0], 0
                for i in range(n):
                    count, off = struct.unpack(">Ii" if version else ">II", ctts[8 + i * 8: 16 + i * 8])
                    for _ in range(count):
                        if k < len(offs):
                            offs[k] = off
                        k += 1
            # edit list start
            shift = 0
            elst_box = _find(fh, body, stop, [b"edts", b"elst"])
            if elst_box:
                elst = _full(fh, elst_box)
                version, count = elst[0], struct.unpack(">I", elst[4:8])[0]
                pos = 8
                for _ in range(count):
                    if version == 1:
                        media_time = struct.unpack(">q", elst[pos + 8: pos + 16])[0]
                        pos += 20
                    else:
                        media_time = struct.unpack(">i", elst[pos + 4: pos + 8])[0]
                        pos += 12
                    if media_time >= 0:
                        shift = media_time
                        break
            stss_box = _find(fh, *stbl, [b"stss"])
            if not stss_box:  # every sample is a sync sample
                idx = range(len(dts))
            else:
                stss = _full(fh, stss_box)
                n = struct.unpack(">I", stss[4:8])[0]
                idx = [struct.unpack(">I", stss[8 + i * 4: 12 + i * 4])[0] - 1 for i in range(n)]
            return sorted(round(max(0, dts[i] + offs[i] - shift) / scale, 4) for i in idx if i < len(dts))
    raise ValueError("no video track")


def keyframes(path: str) -> list[float]:
    st = os.stat(path)
    key = (path, st.st_size, int(st.st_mtime))
    if key in _kf_cache:
        return _kf_cache[key]
    try:
        kf = mp4_keyframes(path)
    except Exception:  # noqa: BLE001  fallback: ask ffprobe (slower, reads packets)
        out = subprocess.run(
            ["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries",
             "packet=pts_time,flags", "-of", "csv=p=0", path],
            capture_output=True, text=True, timeout=600,
        )
        kf = sorted(float(p) for p, _, f in (ln.partition(",") for ln in out.stdout.splitlines())
                    if "K" in f and p not in ("", "N/A"))
    _kf_cache[key] = kf
    return kf


# ---------- thumbnails ----------

def thumbnail(path: str, t: float) -> bytes:
    preview, _ = preview_for(path)
    key = (preview, round(t, 3))
    if key in _thumb_cache:
        _thumb_cache.move_to_end(key)
        return _thumb_cache[key]
    with _thumb_sem:
        out = subprocess.run(
            ["ffmpeg", "-hide_banner", "-loglevel", "error", "-ss", f"{t:.3f}", "-i", preview,
             "-frames:v", "1", "-vf", "scale=-2:96", "-q:v", "6", "-f", "image2", "-c:v", "mjpeg", "pipe:1"],
            capture_output=True, timeout=30,
        )
    if out.returncode != 0 or not out.stdout:
        raise RuntimeError("küçük kare alınamadı")
    _thumb_cache[key] = out.stdout
    if len(_thumb_cache) > 3000:
        _thumb_cache.popitem(last=False)
    return out.stdout


# ---------- preview copy (when the browser cannot play the file) ----------

def start_proxy(src: str, duration: float) -> dict:
    out = proxy_path(src)
    with _lock:
        job = _proxy_jobs.get(src)
        if job and job["state"] == "running":
            return job
        job = {"state": "running", "pct": 0.0, "out": str(out), "error": None}
        _proxy_jobs[src] = job

    def run():
        out.parent.mkdir(parents=True, exist_ok=True)
        part = out.with_suffix(".part.mp4")
        cmd = [
            "ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-i", src,
            "-map", "0:v:0", "-map", "0:a:0?",
            "-vf", "scale=-2:720,format=yuv420p",
            "-c:v", "h264_videotoolbox", "-b:v", "3M",
            "-c:a", "aac", "-b:a", "128k",
            "-movflags", "+faststart", "-progress", "pipe:1", "-nostats", str(part),
        ]
        try:
            p = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
            _proxy_procs.add(p)
            for line in p.stdout:
                if line.startswith("out_time_us=") and duration > 0:
                    try:
                        job["pct"] = min(99.0, int(line.split("=")[1]) / 1e6 / duration * 100)
                    except ValueError:
                        pass
            err = p.stderr.read()
            code = p.wait()
            _proxy_procs.discard(p)
            if code != 0:
                raise RuntimeError(err.strip()[-400:] or "ffmpeg hata verdi")
            part.replace(out)
            job.update(state="done", pct=100.0)
        except Exception as exc:  # noqa: BLE001
            job.update(state="error", error=str(exc))
            part.unlink(missing_ok=True)

    threading.Thread(target=run, daemon=True).start()
    return job


# ---------- cutting ----------

def next_number(folder: Path, stem: str, reserved: set[str]) -> int:
    pat = re.compile(re.escape(stem) + r"_(\d{2,})\.")
    names = (os.listdir(folder) if folder.exists() else []) + list(reserved)
    return max((int(m.group(1)) for f in names if (m := pat.match(f))), default=0) + 1


def target_for(cfg: dict, seg: dict, date: str, ext: str) -> tuple[Path, str]:
    """Category/sub-category become folders; optional tags and the date form the file name."""
    cat = next((c for c in cfg["categories"] if c["name"] == seg.get("category")), None)
    if not cat or seg.get("sub") not in cat["subs"]:
        raise ValueError("kategori seçilmemiş")
    folder = Path(cfg["broll_root"]) / taxonomy.folder_name(cat["name"]) / taxonomy.folder_name(seg["sub"])
    chosen = []
    for axis in cfg["axes"]:
        raw = (seg.get("tags") or {}).get(axis["key"]) or []
        values = raw if isinstance(raw, list) else [raw]
        for value in values:
            if value not in axis["options"]:
                raise ValueError(f"bilinmeyen etiket: {value}")
        if len(values) > 1 and not axis.get("multi"):
            raise ValueError(f"{axis['label']} için tek etiket seçilebilir")
        # option order, not click order, so equal tags always give the same file name
        chosen += [o for o in axis["options"] if o in values]
    stem = "_".join([taxonomy.slug(v) for v in chosen] + [date])
    return folder, stem


def export(payload: dict) -> dict:
    cfg = load_config()
    src, date = payload.get("path", ""), payload.get("date", "")
    if not cfg["broll_root"]:
        raise ValueError("Önce B-roll klasörünü seç.")
    if not Path(cfg["broll_root"]).parent.exists():
        raise ValueError(f"Konum yok: {Path(cfg['broll_root']).parent} (disk takılı mı?)")
    if not os.path.isfile(src):
        raise ValueError("Kaynak video bulunamadı.")
    if not DATE.match(date):
        raise ValueError("Tarih YYYY-AA-GG biçiminde olmalı.")
    ext = Path(src).suffix.lower()
    results, made = [], []
    reserved: set[Path] = set()

    for seg in payload.get("segments") or []:
        try:
            start, end = float(seg["start"]), float(seg["end"])
            if end - start < 0.5:
                raise ValueError("parça çok kısa")
            folder, stem = target_for(cfg, seg, date, ext)
            folder.mkdir(parents=True, exist_ok=True)
            n = next_number(folder, stem, {p.name for p in reserved if p.parent == folder})
            out = folder / f"{stem}_{n:02d}{ext}"
            reserved.add(out)
            # +20 ms so a start snapped to a keyframe never rounds to the previous one
            cmd = [
                "ffmpeg", "-hide_banner", "-loglevel", "error", "-n",
                "-ss", f"{start + 0.02:.3f}", "-i", src, "-t", f"{end - start:.3f}",
                # main video + audio only: drops DJI data tracks and the cover image
                "-map", "0:v:0", "-map", "0:a:0?", "-c", "copy",
                "-map_metadata", "0", "-write_tmcd", "0", "-avoid_negative_ts", "make_zero",
                str(out),
            ]
            p = subprocess.run(cmd, capture_output=True, text=True, timeout=600)
            if p.returncode != 0:
                out.unlink(missing_ok=True)
                raise RuntimeError(p.stderr.strip()[-400:] or "ffmpeg hata verdi")
            made.append(str(out))
            results.append({"id": seg.get("id"), "ok": True, "file": str(out),
                            "rel": str(out.relative_to(cfg["broll_root"]))})
        except Exception as exc:  # noqa: BLE001
            results.append({"id": seg.get("id"), "ok": False, "error": str(exc)})

    if made:
        mark_done(src, made)
    return {"results": results}


# ---------- HTTP ----------

class Handler(BaseHTTPRequestHandler):
    server_version = "BrollCutter/0.2"

    def log_message(self, fmt, *args):  # quiet; errors only
        if len(args) > 1 and str(args[1])[:1] in "45":
            sys.stderr.write("%s - %s\n" % (self.address_string(), fmt % args))

    def _send(self, body: bytes, ctype: str, status=200, cache=False):
        self.send_response(status)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "max-age=3600" if cache else "no-store")
        self.end_headers()
        self.wfile.write(body)

    def _json(self, data, status=200):
        self._send(json.dumps(data, ensure_ascii=False).encode("utf-8"),
                   "application/json; charset=utf-8", status)

    def _allowed(self) -> bool:
        """Only this app's own page may talk to the server, not other sites open in the browser."""
        port = self.server.server_address[1]
        hosts = {f"127.0.0.1:{port}", f"localhost:{port}"}
        origin = self.headers.get("Origin")
        if self.headers.get("Host") in hosts and (origin is None or origin in {f"http://{h}" for h in hosts}):
            return True
        self.send_error(HTTPStatus.FORBIDDEN)
        return False

    def _body(self) -> dict:
        n = int(self.headers.get("Content-Length") or 0)
        return json.loads(self.rfile.read(n) or b"{}")

    def do_GET(self):
        if not self._allowed():
            return
        url = urlparse(self.path)
        q = {k: v[0] for k, v in parse_qs(url.query).items()}
        try:
            if url.path == "/":
                return self._static("index.html")
            if url.path.startswith("/static/"):
                return self._static(url.path[len("/static/"):])
            if url.path == "/api/config":
                return self._json(public_config())
            if url.path == "/api/browse":
                return self._json(browse(q.get("dir", "")))
            if url.path == "/api/probe":
                return self._json(probe(q["path"]))
            if url.path == "/api/keyframes":
                return self._json({"keyframes": keyframes(q["path"])})
            if url.path == "/api/thumb":
                return self._send(thumbnail(q["path"], float(q["t"])), "image/jpeg", cache=True)
            if url.path == "/api/proxy":
                return self._json(_proxy_jobs.get(q["path"]) or {"state": "none"})
            if url.path == "/media":
                return self._media(q["path"])
            self.send_error(HTTPStatus.NOT_FOUND)
        except (BrokenPipeError, ConnectionResetError):
            pass
        except Exception as exc:  # noqa: BLE001
            self._json({"error": str(exc)}, 400)

    def do_POST(self):
        if not self._allowed():
            return
        url = urlparse(self.path)
        try:
            body = self._body()
            if url.path == "/api/config":
                save_config(body)
                return self._json(public_config())
            if url.path == "/api/pick-folder":
                return self._json(pick_folder())
            if url.path == "/api/export":
                with _export_lock:
                    return self._json(export(body))
            if url.path == "/api/proxy":
                return self._json(start_proxy(body["path"], float(body.get("duration") or 0)))
            if url.path == "/api/reveal":
                if os.path.exists(body.get("path", "")):
                    subprocess.run(["open", "-R", body["path"]], check=False)
                return self._json({"ok": True})
            self.send_error(HTTPStatus.NOT_FOUND)
        except Exception as exc:  # noqa: BLE001
            self._json({"error": str(exc)}, 400)

    def _static(self, rel: str):
        f = (STATIC / rel).resolve()
        if STATIC not in f.parents or not f.is_file():
            return self.send_error(HTTPStatus.NOT_FOUND)
        ctype = mimetypes.guess_type(f.name)[0] or "application/octet-stream"
        if ctype.startswith("text") or ctype.endswith("javascript"):
            ctype += "; charset=utf-8"
        self._send(f.read_bytes(), ctype)

    def _media(self, path: str):
        """Range streaming: only the requested bytes of a 15 GB file are read."""
        if not os.path.isfile(path) or Path(path).suffix.lower() not in VIDEO_EXT | {".lrf"}:
            return self.send_error(HTTPStatus.NOT_FOUND)
        size = os.path.getsize(path)
        start, end = 0, size - 1
        rng = self.headers.get("Range")
        if rng:
            m = re.match(r"bytes=(\d*)-(\d*)", rng)
            if m:
                if m.group(1):
                    start = int(m.group(1))
                    if m.group(2):
                        end = min(int(m.group(2)), size - 1)
                elif m.group(2):  # last N bytes
                    start = max(0, size - int(m.group(2)))
            if start >= size:
                self.send_response(HTTPStatus.REQUESTED_RANGE_NOT_SATISFIABLE)
                self.send_header("Content-Range", f"bytes */{size}")
                self.end_headers()
                return
        length = end - start + 1
        self.send_response(206 if rng else 200)
        # .mov/.LRF are served as video/mp4; Chrome and Safari play both
        self.send_header("Content-Type", "video/mp4")
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Content-Length", str(length))
        if rng:
            self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
        self.end_headers()
        with open(path, "rb") as fh:
            fh.seek(start)
            remaining = length
            while remaining > 0:
                chunk = fh.read(min(1 << 20, remaining))
                if not chunk:
                    break
                self.wfile.write(chunk)
                remaining -= len(chunk)


def exit_with_parent() -> None:
    """Stop when the Mac app quits or crashes: its end of our stdin closes.

    A clip being written is finished first. ffmpeg must not share this stdin, so it gets /dev/null.
    """
    lifeline = os.dup(0)  # not inherited by child processes
    null = os.open(os.devnull, os.O_RDONLY)
    os.dup2(null, 0)
    os.close(null)

    def watch():
        while os.read(lifeline, 1024):
            pass
        with _export_lock:
            for p in list(_proxy_procs):
                p.terminate()
            os._exit(0)

    threading.Thread(target=watch, daemon=True).start()


def main():
    global DATA, CONFIG_FILE, STATE_FILE
    ap = argparse.ArgumentParser(description="B-roll cutter")
    ap.add_argument("--port", type=int, default=8765)
    ap.add_argument("--open", action="store_true", help="open in the browser")
    ap.add_argument("--data", type=Path, default=DATA, help="folder for settings")
    ap.add_argument("--exit-with-parent", action="store_true", help="used by the Mac app")
    args = ap.parse_args()
    DATA = args.data
    CONFIG_FILE, STATE_FILE = DATA / "config.json", DATA / "state.json"
    if args.exit_with_parent:
        exit_with_parent()
    for tool in ("ffmpeg", "ffprobe"):
        if not shutil.which(tool):
            sys.exit(f"{tool} bulunamadı. Terminalde şunu çalıştır: brew install ffmpeg")
    DATA.mkdir(parents=True, exist_ok=True)
    try:
        srv = ThreadingHTTPServer(("127.0.0.1", args.port), Handler)
    except OSError:
        sys.exit(f"Port {args.port} kullanımda. Uygulama zaten açık olabilir: "
                 f"http://127.0.0.1:{args.port}/ adresini dene ya da o pencereyi kapatıp yeniden başlat.")
    url = f"http://127.0.0.1:{args.port}/"
    print(f"B-roll cutter running at {url}  (Ctrl+C to stop)")
    if args.open:
        threading.Timer(0.6, lambda: webbrowser.open(url)).start()
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        print("\nStopped.")


if __name__ == "__main__":
    main()
