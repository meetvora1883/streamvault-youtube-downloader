"""Automated tests for StreamVault UpdateManager, SemVer, Ed25519 manifest signing, and security guards."""
import base64
import json
import subprocess
from pathlib import Path

import pytest

from src.scripts.release_manifest import (
    build_manifest,
    canonical_manifest_bytes,
    sha256_file,
    sign_ed25519,
    verify_ed25519,
)

ROOT = Path(__file__).resolve().parents[2]
UPDATER_JS = ROOT / "src" / "ui" / "shared" / "update-manager.js"
VERSION_JSON = ROOT / "src" / "version.json"


def _node_eval(js_expr: str):
    harness = f"""
const fs = require('fs');
global.window = {{ Studio: {{ store: {{ get: (_, d) => d, set: () => {{}} }} }} }};
global.document = {{ dispatchEvent: () => {{}} }};
global.CustomEvent = function(n, o) {{ this.name = n; this.detail = o && o.detail; }};
eval(fs.readFileSync({json.dumps(str(UPDATER_JS))}, 'utf8'));
const U = window.Studio.updater;
const out = ({js_expr});
console.log(JSON.stringify(out));
"""
    res = subprocess.run(["node", "-e", harness], capture_output=True, text=True, check=True)
    return json.loads(res.stdout.strip())


def test_semver_comparisons():
    assert _node_eval("U.compareSemver('3.10.0', '3.9.0')") == 1
    assert _node_eval("U.compareSemver('3.10.1', '3.10.0')") == 1
    assert _node_eval("U.compareSemver('3.15.0', '3.15.0')") == 0
    assert _node_eval("U.compareSemver('3.15.0-beta.1', '3.15.0')") == -1
    assert _node_eval("U.compareSemver('3.15.0-beta.2', '3.15.0-beta.1')") == 1
    assert _node_eval("U.compareSemver('3.9.0', '3.10.0')") == -1


def test_release_channel_and_draft_filtering():
    releases = [
        {"tag_name": "v3.16.0", "draft": True, "prerelease": False},
        {"tag_name": "v3.16.0-beta.1", "draft": False, "prerelease": True},
        {"tag_name": "v3.14.1", "draft": False, "prerelease": False},
        {"tag_name": "v3.15.0", "draft": False, "prerelease": False},
    ]
    stable = _node_eval(f"U.selectEligibleRelease({json.dumps(releases)}, 'stable').tag_name")
    beta = _node_eval(f"U.selectEligibleRelease({json.dumps(releases)}, 'beta').tag_name")
    assert stable == "v3.15.0"
    assert beta == "v3.16.0-beta.1"


def test_trusted_github_url_validation():
    assert _node_eval("U.isTrustedGitHubUrl('https://github.com/meetvora1883/streamvault-youtube-downloader/releases/download/v3.15.0/app.apk')") is True
    assert _node_eval("U.isTrustedGitHubUrl('https://objects.githubusercontent.com/github-production-release-asset/123')") is True
    assert _node_eval("U.isTrustedGitHubUrl('http://github.com/a/b')") is False
    assert _node_eval("U.isTrustedGitHubUrl('https://evil.example.com/app.apk')") is False


def test_manifest_generation_and_ed25519_verification(tmp_path):
    cryptography = pytest.importorskip("cryptography")
    from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
    from cryptography.hazmat.primitives import serialization

    priv = Ed25519PrivateKey.generate()
    priv_raw = priv.private_bytes(
        encoding=serialization.Encoding.Raw,
        format=serialization.PrivateFormat.Raw,
        encryption_algorithm=serialization.NoEncryption(),
    )
    pub_raw = priv.public_key().public_bytes(
        encoding=serialization.Encoding.Raw,
        format=serialization.PublicFormat.Raw,
    )
    priv_b64 = base64.b64encode(priv_raw).decode("ascii")
    pub_b64 = base64.b64encode(pub_raw).decode("ascii")

    apk = tmp_path / "StreamVault-Android.apk"
    apk.write_bytes(b"PK\x03\x04fake-apk-bytes")
    exe = tmp_path / "StreamVault-Setup.exe"
    exe.write_bytes(b"MZfake-exe-bytes")

    manifest, checksums = build_manifest(
        VERSION_JSON, "meetvora1883", "streamvault-youtube-downloader",
        "v3.15.0", "stable", apk, exe, None, "Test release",
    )
    assert len(checksums) == 2
    assert manifest["platforms"]["android"]["sha256"] == sha256_file(apk)
    assert manifest["platforms"]["windows"]["sha256"] == sha256_file(exe)

    payload = canonical_manifest_bytes(manifest)
    sig = sign_ed25519(payload, priv_b64)
    assert verify_ed25519(payload, sig, pub_b64) is True

    # Tampered manifest must fail verification
    tampered = dict(manifest)
    tampered["release_version"] = "9.9.9"
    with pytest.raises(Exception):
        verify_ed25519(canonical_manifest_bytes(tampered), sig, pub_b64)
