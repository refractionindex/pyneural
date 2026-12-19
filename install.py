#!/usr/bin/env python3
"""Create a local virtual environment, install Pyneural, and start the editor."""

from __future__ import annotations

import argparse
import os
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent
VENV = ROOT / ".venv"
MIN_PYTHON = (3, 11)


def venv_python() -> Path:
    if os.name == "nt":
        return VENV / "Scripts" / "python.exe"
    return VENV / "bin" / "python"


def venv_pyneural() -> Path:
    if os.name == "nt":
        return VENV / "Scripts" / "pyneural.exe"
    return VENV / "bin" / "pyneural"


def fail(message: str, code: int = 1) -> None:
    print(f"Install failed: {message}", file=sys.stderr)
    raise SystemExit(code)


def run(command: list[str], **kwargs) -> None:
    print("+", " ".join(command))
    try:
        subprocess.run(command, check=True, **kwargs)
    except subprocess.CalledProcessError as exc:
        fail(f"command exited with status {exc.returncode}: {' '.join(command)}")


def check_python() -> None:
    if sys.version_info < MIN_PYTHON:
        current = ".".join(str(part) for part in sys.version_info[:3])
        needed = ".".join(str(part) for part in MIN_PYTHON)
        fail(f"Python {needed} or newer is required. This interpreter is {current}.")


def ensure_venv() -> None:
    python = venv_python()
    if python.is_file():
        print(f"Using existing virtual environment at {VENV}")
        return
    print(f"Creating virtual environment at {VENV}")
    try:
        run([sys.executable, "-m", "venv", str(VENV)])
    except SystemExit:
        fail(
            "could not create a virtual environment. "
            "On Debian or Ubuntu, install the python3-venv package and try again."
        )
    if not python.is_file():
        fail(f"virtual environment was created, but {python} is missing")


def venv_has_pip() -> bool:
    result = subprocess.run(
        [str(venv_python()), "-m", "pip", "--version"],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        check=False,
    )
    return result.returncode == 0


def ensure_pip() -> None:
    if venv_has_pip():
        return
    print("pip is missing from the virtual environment; trying ensurepip")
    result = subprocess.run(
        [str(venv_python()), "-m", "ensurepip", "--upgrade"],
        check=False,
    )
    if result.returncode == 0 and venv_has_pip():
        return
    if shutil.which("uv"):
        print("Using uv to install packages")
        return
    fail(
        "pip is not available in the virtual environment. "
        "Install pip, or install uv, then run the installer again."
    )


def install_package() -> None:
    ensure_pip()
    python = str(venv_python())
    if venv_has_pip():
        run([python, "-m", "pip", "install", "--upgrade", "pip"])
        run([python, "-m", "pip", "install", "-e", str(ROOT)])
        return
    uv = shutil.which("uv")
    if not uv:
        fail("neither pip nor uv is available to install dependencies")
    run([uv, "pip", "install", "--python", python, "-e", str(ROOT)])


def write_launchers() -> None:
    if os.name == "nt":
        launcher = ROOT / "Pyneural.bat"
        launcher.write_text(
            "@echo off\r\n"
            "cd /d \"%~dp0\"\r\n"
            "if not exist \".venv\\Scripts\\pyneural.exe\" (\r\n"
            "  echo Pyneural is not installed yet. Run install.bat first.\r\n"
            "  exit /b 1\r\n"
            ")\r\n"
            "\".venv\\Scripts\\pyneural.exe\" %*\r\n",
            encoding="utf-8",
        )
    else:
        launcher = ROOT / "pyneural"
        launcher.write_text(
            "#!/usr/bin/env bash\n"
            "set -euo pipefail\n"
            "ROOT=\"$(cd \"$(dirname \"$0\")\" && pwd)\"\n"
            "if [[ ! -x \"$ROOT/.venv/bin/pyneural\" ]]; then\n"
            "  echo \"Pyneural is not installed yet. Run ./install.sh first.\" >&2\n"
            "  exit 1\n"
            "fi\n"
            "exec \"$ROOT/.venv/bin/pyneural\" \"$@\"\n",
            encoding="utf-8",
        )
        launcher.chmod(0o755)
    print(f"Wrote launcher: {launcher.name}")


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Install Pyneural and start the editor.")
    parser.add_argument("--no-launch", action="store_true", help="install only; do not start the app")
    parser.add_argument("--no-browser", action="store_true", help="start the app without opening a browser")
    parser.add_argument("--port", type=int, default=8000, help="preferred port when launching")
    return parser.parse_args()


def main() -> None:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(line_buffering=True)
    args = parse_args()
    os.chdir(ROOT)
    print("Pyneural installer")
    print(f"Project folder: {ROOT}")
    check_python()
    if not (ROOT / "frontend" / "index.html").is_file():
        fail("frontend/index.html is missing. Run the installer from a complete Pyneural folder.")
    if shutil.which(sys.executable) is None and not Path(sys.executable).exists():
        fail("could not locate the current Python interpreter")

    ensure_venv()
    install_package()
    write_launchers()
    (ROOT / "sessions").mkdir(exist_ok=True)
    (ROOT / "cache").mkdir(exist_ok=True)

    print()
    print("Setup complete.")
    if os.name == "nt":
        print("Start Pyneural later with: Pyneural.bat")
    else:
        print("Start Pyneural later with: ./pyneural")

    if args.no_launch:
        return

    command = [str(venv_pyneural()), "--port", str(args.port)]
    if args.no_browser:
        command.append("--no-browser")
    print()
    print("Starting Pyneural...")
    try:
        raise SystemExit(subprocess.call(command))
    except KeyboardInterrupt:
        raise SystemExit(0)


if __name__ == "__main__":
    main()
