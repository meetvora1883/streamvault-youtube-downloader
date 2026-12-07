"""Static audit ensuring src/ui/mobile/ and mobile-reachable code paths do not leak PC/server strings."""
import sys
from pathlib import Path

FORBIDDEN = ("Ctrl+", "Collapse sidebar", "Browser integration", "Processed on the server", "FastAPI", "Electron")
ui_dir = Path(__file__).resolve().parents[1] / "ui"
mobile_dir = ui_dir / "mobile"

errors = []
for p in sorted(mobile_dir.rglob("*")):
    if not p.is_file():
        continue
    text = p.read_text(encoding="utf-8", errors="replace")
    for token in FORBIDDEN:
        if token in text:
            errors.append(f"mobile/{p.name}: contains forbidden string {token!r}")

# Verify shared/ files guard PC-only UI behind !isMob / !isMobApp / !A.config.native
app_views = (ui_dir / "shared" / "app-views.js").read_text(encoding="utf-8")
if "Collapse sidebar" in app_views and "!isMob" not in app_views:
    errors.append("shared/app-views.js: 'Collapse sidebar' is not guarded by !isMob")

boot_js = (ui_dir / "shared" / "boot.js").read_text(encoding="utf-8")
if "keydown" in boot_js and "if (!isMobApp)" not in boot_js:
    errors.append("shared/boot.js: desktop keydown shortcuts are not guarded by !isMobApp")

if errors:
    for e in errors:
        print("FAIL:", e)
    sys.exit(1)

print(f"OK: {mobile_dir} and shared mobile guards passed independence check (0 leaks).")
