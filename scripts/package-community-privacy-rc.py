"""Package the privacy candidate without rebuilding the verified client."""

import hashlib
import json
import shutil
import subprocess
import tempfile
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo


REPO = Path(__file__).resolve().parent.parent
RELEASE = "0.1.0-beta.4"
CANDIDATE = f"{RELEASE}-rc.2"
RC1 = REPO / ".release" / f"{RELEASE}-rc.1"
OUTPUT = REPO / ".release" / CANDIDATE
CLIENT_NAME = f"HKC-StreamConnect-Client-{CANDIDATE}.zip"
BACKEND_NAME = f"HKC-StreamConnect-Backend-{CANDIDATE}.zip"
RC1_CLIENT = "9061cef814f314207fdcaa29f6d43673c2b2668fd374dd14cc986b728c1be6ce"
RC1_BACKEND = "ebdafa1edec080695acd1a23bcc51d2867b346df33b0d54b40314a2ffd693742"
MOD = "HKC_StreamConnect/"
DOCS = f"docs/releases/{RELEASE}/"
CLIENT_DOCS = (
    "CLIENT-INSTALLATION.md",
    "CLIENT-UPDATE.md",
    "KNOWN-LIMITATIONS.md",
    "PRIVACY-DRAFT.md",
    "RELEASE-NOTES.md",
    "THIRD-PARTY-NOTICES-CLIENT.md",
)


def sha256(data):
    return hashlib.sha256(data).hexdigest()


def write_json(path, content):
    path.write_bytes((json.dumps(content, ensure_ascii=False, indent=2) + "\n").encode())


def pack_client(stage, original):
    with ZipFile(original) as previous:
        runtime = {name: previous.read(name) for name in (
            MOD + "HKC.StreamConnect.Client.dll", MOD + "ModInfo.xml"
        )}
    if sha256(runtime[MOD + "HKC.StreamConnect.Client.dll"]) != (
        "eaadd2f659e7f03e8b32d6cd9eebf5c83b50abea9e91af3e4e2037e0d389b05e"
    ):
        raise ValueError("Unexpected RC.1 client DLL")

    for name in ("LICENSE", "EULA.md", *(DOCS + name for name in CLIENT_DOCS)):
        runtime[name] = (REPO / name).read_text(encoding="utf-8-sig").encode()

    public = stage / "public"
    public.mkdir()
    client = public / CLIENT_NAME
    with ZipFile(client, "w", compression=ZIP_DEFLATED) as archive:
        for name, content in sorted(runtime.items()):
            archive.writestr(ZipInfo(name, (2000, 1, 1, 0, 0, 0)), content, compress_type=ZIP_DEFLATED)
    with ZipFile(client) as archive:
        if archive.testzip() or {n: archive.read(n) for n in archive.namelist()} != runtime:
            raise RuntimeError("Client ZIP verification failed")
    write_json(public / "release-metadata.json", {
        "releaseVersion": RELEASE,
        "clientVersion": RELEASE,
        "candidateVersion": CANDIDATE,
        "status": "release-candidate",
        "supportedGameVersion": "7 Days to Die 3.4.0 (b10)",
        "eacRequired": False,
        "eacMustBeDisabled": True,
        "fileName": CLIENT_NAME,
        "sizeBytes": client.stat().st_size,
        "sha256": sha256(client.read_bytes()),
        "changelog": [
            "Gateway-Datenbereinigung für bestätigte Lösch- und Opt-out-Anfragen.",
            "Gerätebereinigung nach Inaktivität. Client-DLL unverändert gegenüber RC.1.",
        ],
        "downloadPath": f"/assets/releases/{CLIENT_NAME}",
    })
    return [
        {"path": name, "sizeBytes": len(data), "sha256": sha256(data)}
        for name, data in sorted(runtime.items())
    ]


def main():
    if OUTPUT.exists():
        raise FileExistsError(OUTPUT)
    rev = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=REPO, text=True).strip()
    originals = {
        RC1 / "public" / f"HKC-StreamConnect-Client-{RELEASE}-rc.1.zip": RC1_CLIENT,
        RC1 / "operator" / f"HKC-StreamConnect-Backend-{RELEASE}-rc.1.zip": RC1_BACKEND,
    }
    for path, expected in originals.items():
        if sha256(path.read_bytes()) != expected:
            raise ValueError(f"Unexpected checksum: {path.name}")

    with tempfile.TemporaryDirectory(prefix="privacy-rc-", dir=OUTPUT.parent) as temp:
        stage = Path(temp) / CANDIDATE
        stage.mkdir()
        operator = stage / "operator"
        subprocess.run([
            "pwsh", "-NoProfile", "-File", str(REPO / "scripts/package-community-backend.ps1"),
            "-OutputDirectory", str(operator),
        ], cwd=REPO, check=True)
        deployment = json.loads((operator / "deployment-manifest.json").read_text())
        if deployment["sourceCommit"] != rev or deployment["candidateVersion"] != CANDIDATE:
            raise ValueError("Unexpected candidate revision in deployment manifest")
        client_entries = pack_client(stage, next(iter(originals)))
        maintenance = operator / "maintenance"
        maintenance.mkdir()
        shutil.copyfile(REPO / "deploy/maintenance/Invoke-RetentionCleanup.ps1",
                        maintenance / "Invoke-RetentionCleanup.ps1")
        artifacts = [
            {
                "path": path.relative_to(stage).as_posix(),
                "sizeBytes": path.stat().st_size,
                "sha256": sha256(path.read_bytes()),
                "audience": "client-candidate" if path.parent.name == "public" else "operator-only",
            }
            for path in sorted(stage.rglob("*"))
            if path.is_file()
        ]
        manifest = stage / "release-manifest.json"
        write_json(manifest, {
            "schemaVersion": 1,
            "releaseVersion": RELEASE,
            "candidateVersion": CANDIDATE,
            "status": "release-candidate",
            "publication": "local-only",
            "sourceCommit": rev,
            "productionBaseCommit": deployment["baseCommit"],
            "components": {"client": RELEASE, **deployment["components"]},
            "previousCandidateClientSha256": RC1_CLIENT,
            "previousCandidateBackendSha256": RC1_BACKEND,
            "artifacts": artifacts,
            "clientZipEntries": client_entries,
        })
        sums = "".join(f"{item['sha256']}  {item['path']}\n" for item in artifacts)
        sums += f"{sha256(manifest.read_bytes())}  release-manifest.json\n"
        (stage / "SHA256SUMS.txt").write_bytes(sums.encode("ascii"))
        stage.rename(OUTPUT)
    print(OUTPUT)
    print((OUTPUT / "SHA256SUMS.txt").read_text(), end="")


if __name__ == "__main__":
    main()
