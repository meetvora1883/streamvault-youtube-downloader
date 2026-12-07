"""Static audit ensuring src/ui/mobile/ contains zero desktop/browser leakage strings."""
import sys
from pathlib import Path

FORBIDDEN = ("Ctrl+", "Browser integration", "Processed on the server", "FastAPI", "Electron")
mobile_dir = Path(__file__).resolve().parents[1] / "ui" / "mobile"

errors = []
for p in sorted(mobile_dir.rglob("*")):
    if not p.is_file():
        continue
    text = p.read_text(encoding="utf-8", errors="replace")
    for token in FORBIDDEN:
        if token in text:
            errors.append(f"{p.name}: contains forbidden string {token!r}")

if errors:
    for e in errors:
        print("FAIL:", e)
    sys.exit(1)

print(f"OK: {mobile_dir} passed mobile independence check (0 forbidden strings).")
