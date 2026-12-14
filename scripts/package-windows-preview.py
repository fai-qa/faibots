"""Assemble a portable Windows app from this checkout and its electron-builder win-unpacked output."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile
import zipfile

SOURCE = Path(__file__).resolve().parents[1]
TOP = "faibots preview"
NOTICES = json.loads((SOURCE / "scripts/windows-notices.json").read_text(encoding="utf-8"))
GUIDE = """faibots {version} for Windows x64 (portable)
Source revision {commit}

Extract the whole ZIP, then double-click Open faibots.cmd.
Keep the app folder next to the launcher. This Windows download is unsigned.
Open WORKSPACE.md for dashboards, reports, workflows, schedules and analytics.
Open client-kit/README.md for a dashboard exercise with a CSV and an importable workflow.
See Capability guide.md for meetings, reviewed changes, bots and local plugins.
See VOICE.md to download a speech model for the included offline speech engine.

For bot tasks, open Settings > Models & providers. Choose Check account for
Codex, or use the test action for your configured API provider.
Choose its model in the profile for fai. For a trial with fictional quotes,
create a project and give fai this job in chat.

Compare two quotes. Atlas costs QAR 920 and delivers in four days. Wadi costs
QAR 990 and delivers in two days. I need delivery in three days. Prepare a
short decision memo in a work brief for my review.

If the result meets your needs, choose Accept result, then Save to project.
Open the saved Page in the project's Space. Choose Ask fai, enter
"Which supplier can meet my three-day deadline, and what is the extra cost?"
and select Send to fai. The answer returns to your main chat.

The portable app stores chats and settings separately from the installed app.
If you used an earlier portable version on this computer, quit it first.
The launcher reuses your portable profile, including its saved workspace folder.
"""

def assemble(app, target):
    if target.exists() or target.is_relative_to(app):
        raise ValueError("Choose a new ZIP path outside the packaged app.")
    if not target.parent.is_dir():
        raise ValueError("The ZIP destination folder must exist.")
    subprocess.run(["node", str(SOURCE / "scripts/check-packaged-credentials.mjs"), str(app)], cwd=SOURCE, check=True)
    pdf = app / "resources/app.asar.unpacked/node_modules/unpdf"
    required = [app / "faibots.exe", app / "resources/app.asar"]
    voice = app / "resources/voice"
    required.extend(app / "resources/spelling" / name for name in NOTICES["spellingFiles"])
    required.extend(voice / name for name in ("faibots-whisper.exe", "faibots-whisper-avx2.exe", "LICENSE-whisper.txt"))
    required.extend(pdf / name for name in NOTICES["pdfFiles"])
    for source in required:
        if not source.is_file() or not source.stat().st_size:
            raise ValueError(f"Missing required package file: {source.name}")

    version = json.loads((SOURCE / "package.json").read_text(encoding="utf-8"))["version"]
    commit = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=SOURCE, text=True).strip()
    trail = SOURCE / NOTICES["proComponent"]
    pro = trail.read_text(encoding="utf-8").splitlines()[0].removeprefix("// ")
    if "affectUI Pro" not in pro:
        raise ValueError("Missing integrated component license notice.")
    blocked = {".git", ".env", "secrets.json", "faibots.db", "faibots.db-shm", "faibots.db-wal"}
    with tempfile.TemporaryDirectory(dir=target.parent) as staging:
        temporary = Path(staging) / "preview.zip"
        with zipfile.ZipFile(temporary, "x", zipfile.ZIP_DEFLATED, compresslevel=3) as archive:
            guide = GUIDE.format(version=version, commit=commit).replace("\n", "\r\n")
            archive.writestr(f"{TOP}/Read me.txt", guide.encode("utf-8"))
            docs = SOURCE / "docs"
            archive.write(docs / "VOICE.md", f"{TOP}/VOICE.md")
            archive.write(docs / "CAPABILITIES.md", f"{TOP}/Capability guide.md")
            archive.write(docs / "OFFICE-EXPORT.md", f"{TOP}/OFFICE-EXPORT.md")
            archive.write(docs / "CONNECTIONS.md", f"{TOP}/CONNECTIONS.md")
            archive.write(docs / "WORKSPACE.md", f"{TOP}/WORKSPACE.md")
            archive.write(docs / "VISUAL-EXPORT.md", f"{TOP}/VISUAL-EXPORT.md")
            for name in ("README.md", "quickstart-ar.md", "weekly-deliveries.csv", "delivery-review.faibots-workflow.json", "doha-delivery-review.html"):
                archive.write(docs / "client-kit" / name, f"{TOP}/client-kit/{name}")
            workspace_guide = (docs / "WORKSPACE.md").read_text(encoding="utf-8")
            images = re.findall(r"!?\[[^\]\n]*\]\((media/[\w.-]+)\)", workspace_guide)
            for image in sorted(set(images)):
                archive.write(docs / image, f"{TOP}/{image}")
            archive.writestr(f"{TOP}/THIRD_PARTY_LICENSES/affectui-Pro.txt", (pro + "\n").encode("utf-8"))
            launcher_name = "Open faibots.cmd"
            launcher = (SOURCE / "scripts" / launcher_name).read_text(encoding="utf-8").replace("\n", "\r\n")
            archive.writestr(f"{TOP}/{launcher_name}", launcher.encode("utf-8"))
            for name, source in NOTICES["files"].items():
                archive.write(SOURCE / source, f"{TOP}/{name}")
            for path in sorted(app.rglob("*")):
                if path.is_symlink() or path.is_junction() or path.name.casefold() in blocked or path.name.casefold().startswith(".env."):
                    raise ValueError(f"Unexpected file in packaged app: {path.name}")
                if path.is_file():
                    archive.write(path, f"{TOP}/app/{path.relative_to(app).as_posix()}")
        with temporary.open("rb") as stream:
            digest = hashlib.file_digest(stream, "sha256").hexdigest()
        # Publish the finished file only if no other build has taken its destination.
        os.link(temporary, target)
    print(f"{digest}  {target.name}")

if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("app", type=Path, help="Path to the built win-unpacked folder")
    parser.add_argument("zip", type=Path, help="New ZIP file on the local NTFS volume")
    args = parser.parse_args()
    assemble(args.app.resolve(strict=True), args.zip.resolve())
