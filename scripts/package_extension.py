"""Build the extension download served by the site: frontend/public/askvdio-extension.zip.

Run this after changing anything in extension/, and commit the new zip."""

import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SOURCE = ROOT / "extension"
OUTPUT = ROOT / "frontend" / "public" / "askvdio-extension.zip"
FOLDER = "askvdio-extension"  # what the user picks in "Load unpacked"
SKIP = {"README.md"}


def main() -> None:
    files = sorted(p for p in SOURCE.rglob("*") if p.is_file() and p.name not in SKIP)
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(OUTPUT, "w", zipfile.ZIP_DEFLATED) as zf:
        for path in files:
            zf.write(path, f"{FOLDER}/{path.relative_to(SOURCE).as_posix()}")
    print(f"{OUTPUT.relative_to(ROOT)}: {len(files)} files, {OUTPUT.stat().st_size // 1024} KB")


if __name__ == "__main__":
    main()
