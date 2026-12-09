"""Generate, sign (Ed25519), and verify StreamVault release-manifest.json and checksums.txt."""
import argparse
import base64
import datetime
import hashlib
import json
import os
import sys
from pathlib import Path


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        while chunk := f.read(65536):
            h.update(chunk)
    return h.hexdigest()


def canonical_manifest_bytes(manifest: dict) -> bytes:
    body = {k: v for k, v in manifest.items() if k != "signature"}
    return json.dumps(body, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode("utf-8")


def sign_ed25519(payload: bytes, priv_b64: str) -> str:
    from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
    raw = base64.b64decode(priv_b64.strip())
    if len(raw) != 32:
        raise ValueError("Ed25519 private key must be 32 raw bytes (base64 encoded)")
    key = Ed25519PrivateKey.from_private_bytes(raw)
    sig = key.sign(payload)
    return base64.b64encode(sig).decode("ascii")


def verify_ed25519(payload: bytes, sig_b64: str, pub_b64: str) -> bool:
    from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey
    raw_pub = base64.b64decode(pub_b64.strip())
    sig = base64.b64decode(sig_b64.strip().replace("-", "+").replace("_", "/"))
    key = Ed25519PublicKey.from_public_bytes(raw_pub)
    key.verify(sig, payload)
    return True


def build_manifest(
    version_json: Path,
    owner: str,
    repo: str,
    tag: str,
    channel: str,
    apk_path: Path | None,
    win_setup_path: Path | None,
    win_portable_path: Path | None,
    summary: str,
    cert_sha256: str = "",
) -> tuple[dict, list[str]]:
    meta = json.loads(version_json.read_text(encoding="utf-8"))
    rel_ver = meta["version"]
    base_dl = f"https://github.com/{owner}/{repo}/releases/download/{tag}"
    platforms = {}
    checksums = []

    if apk_path and apk_path.is_file():
        digest = sha256_file(apk_path)
        size = apk_path.stat().st_size
        platforms["android"] = {
            "package_id": "com.streamvault.app",
            "version_code": int(meta["build_number"]),
            "asset": apk_path.name,
            "url": f"{base_dl}/{apk_path.name}",
            "sha256": digest,
            "size": size,
            "signing_certificate_sha256": cert_sha256.lower().strip(),
        }
        checksums.append(f"{digest}  {apk_path.name}")

    if win_setup_path and win_setup_path.is_file():
        digest = sha256_file(win_setup_path)
        size = win_setup_path.stat().st_size
        platforms["windows"] = {
            "architecture": "x64",
            "distribution": "nsis",
            "asset": win_setup_path.name,
            "url": f"{base_dl}/{win_setup_path.name}",
            "sha256": digest,
            "size": size,
        }
        checksums.append(f"{digest}  {win_setup_path.name}")

    if win_portable_path and win_portable_path.is_file():
        digest = sha256_file(win_portable_path)
        size = win_portable_path.stat().st_size
        platforms["windows_portable"] = {
            "architecture": "x64",
            "distribution": "portable",
            "asset": win_portable_path.name,
            "url": f"{base_dl}/{win_portable_path.name}",
            "sha256": digest,
            "size": size,
        }
        checksums.append(f"{digest}  {win_portable_path.name}")

    manifest = {
        "schema_version": 1,
        "product": "StreamVault",
        "release_version": rel_ver,
        "build_number": int(meta["build_number"]),
        "channel": channel,
        "published_at": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "minimum_supported_version": meta.get("minimum_supported_version", "3.10.0"),
        "notes": {"summary": summary, "details": []},
        "platforms": platforms,
    }
    return manifest, checksums


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--version-json", default="src/version.json")
    p.add_argument("--out-dir", default="dist-release")
    p.add_argument("--tag", required=True)
    p.add_argument("--channel", default="stable")
    p.add_argument("--apk", default="")
    p.add_argument("--win-setup", default="")
    p.add_argument("--win-portable", default="")
    p.add_argument("--summary", default="StreamVault release")
    p.add_argument("--key-id", default="streamvault-release-key-1")
    p.add_argument("--private-key-env", default="STREAMVAULT_MANIFEST_ED25519_PRIVATE_KEY")
    p.add_argument("--verify-only", action="store_true")
    args = p.parse_args()

    vpath = Path(args.version_json)
    meta = json.loads(vpath.read_text(encoding="utf-8"))
    out_dir = Path(args.out_dir)

    if args.verify_only:
        manifest = json.loads((out_dir / "release-manifest.json").read_text(encoding="utf-8"))
        sig = manifest.get("signature", {})
        pub_b64 = meta["public_keys"][sig["public_key_id"]]
        verify_ed25519(canonical_manifest_bytes(manifest), sig["value"], pub_b64)
        print("OK: release-manifest.json signature verified.")
        return

    out_dir.mkdir(parents=True, exist_ok=True)
    manifest, checksums = build_manifest(
        vpath,
        meta["github_owner"],
        meta["github_repo"],
        args.tag,
        args.channel,
        Path(args.apk) if args.apk else None,
        Path(args.win_setup) if args.win_setup else None,
        Path(args.win_portable) if args.win_portable else None,
        args.summary,
    )
    priv_b64 = os.environ.get(args.private_key_env, "").strip()
    if not priv_b64:
        raise SystemExit(f"Missing {args.private_key_env} environment variable for Ed25519 signing.")

    sig_val = sign_ed25519(canonical_manifest_bytes(manifest), priv_b64)
    manifest["signature"] = {
        "algorithm": "Ed25519",
        "public_key_id": args.key_id,
        "value": sig_val,
    }
    (out_dir / "release-manifest.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    (out_dir / "release-manifest.sig").write_text(sig_val + "\n", encoding="utf-8")
    (out_dir / "checksums.txt").write_text("\n".join(checksums) + "\n", encoding="utf-8")
    print(f"Generated signed release-manifest.json and checksums.txt in {out_dir}")


if __name__ == "__main__":
    main()
