"""Locate external tools (FFmpeg, Deno/Node) even when PATH hasn't been refreshed after installing them."""
import glob, os, shutil, sys
from pathlib import Path

HERE = Path(__file__).resolve().parents[2]  # project root (or bundle dir)


def _exe(name: str) -> str:
    return name + (".exe" if os.name == "nt" else "")


def _dirs():
    out = []
    env = os.environ.get("FFMPEG_LOCATION", "").strip()
    if env:
        p = Path(env); out.append(p.parent if p.is_file() else p)
    out += [HERE / "bin", HERE / "src" / "bin", Path(sys.executable).parent / "bin"]
    if os.name == "nt":
        la, up = os.environ.get("LOCALAPPDATA", ""), os.environ.get("USERPROFILE", "")
        pf, pd = os.environ.get("ProgramFiles", r"C:\Program Files"), os.environ.get("ProgramData", r"C:\ProgramData")
        out += [Path(la) / "Microsoft" / "WinGet" / "Links", Path(up) / ".deno" / "bin", Path(pf) / "nodejs", Path(pf) / "ffmpeg" / "bin",
                Path(r"C:\ffmpeg\bin"), Path(pd) / "chocolatey" / "bin", Path(up) / "scoop" / "shims"]
        pk = Path(la) / "Microsoft" / "WinGet" / "Packages"
        for pat in ("Gyan.FFmpeg*/ffmpeg-*/bin", "Gyan.FFmpeg*", "BtbN.FFmpeg*/*/bin", "DenoLand.Deno*", "OpenJS.NodeJS*/node-*"):
            out += [Path(p) for p in glob.glob(str(pk / pat))]
    else:
        out += [Path("/usr/local/bin"), Path("/opt/homebrew/bin"), Path.home() / ".deno" / "bin"]
    return out


def find_tool(name: str):
    p = shutil.which(name)
    if p: return p
    for d in _dirs():
        f = d / _exe(name)
        if f.is_file(): return str(f)
    return None


def ffmpeg_dir():
    p = find_tool("ffmpeg")
    return str(Path(p).parent) if p else None


def js_runtimes() -> dict:
    """Runtimes yt-dlp can use to solve YouTube's JavaScript challenges (needed for most YouTube formats)."""
    return {n: {"path": p} for n in ("deno", "node", "bun") if (p := find_tool(n))}
