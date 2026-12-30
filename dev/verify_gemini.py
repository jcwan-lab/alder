"""Interactive macOS launcher for the fixed, billable Gemini project replay."""

import hashlib
import json
import select
import subprocess
import sys
from pathlib import Path
from typing import Annotated

from pydantic import BaseModel, ConfigDict, Field, SecretStr

ROOT = Path(__file__).resolve().parents[1]
DESTINATION = {
    "provider": "Gemini",
    "endpoint": "https://generativelanguage.googleapis.com/v1beta/openai",
    "model": "gemini-3.1-flash-lite",
}
IDLE_SECONDS = 600


class Credential(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, hide_input_in_errors=True)
    binding: list[Annotated[int, Field(ge=0, le=255)]] = Field(min_length=32, max_length=32)
    api_key: SecretStr = Field(exclude=True, repr=False)

    def validated_key(self) -> SecretStr:
        destination = json.dumps(DESTINATION, separators=(",", ":")).encode()
        if bytes(self.binding) != hashlib.sha256(destination).digest():
            raise ValueError("Wrong model destination")
        value = self.api_key.get_secret_value()
        if not 1 <= len(value) <= 2048 or not all("!" <= ch <= "~" for ch in value):
            raise ValueError("Invalid credential")
        return self.api_key


def load_key(*, scoped: bool) -> SecretStr:
    service = "app.alder.desktop.model" + (".Gemini" if scoped else "")
    raw = subprocess.check_output(
        ["/usr/bin/security", "find-generic-password", "-s", service, "-a", "local-model-v1", "-w"],
        timeout=420,
        stderr=subprocess.DEVNULL,
    )
    return Credential.model_validate_json(raw).validated_key()


def run_suite(key: SecretStr, suite: str) -> int:
    if suite not in {"check", "follow"}:
        raise ValueError("Unknown suite")
    # A new interpreter sees current code. Never put the credential in argv or environment.
    return subprocess.run(
        [sys.executable, "-I", "-B", "-u", str(ROOT / "dev/gemini_replay.py"), suite],
        cwd=ROOT,
        input=key.get_secret_value().encode("ascii"),
        stderr=subprocess.DEVNULL,
        timeout=900,
        check=False,
    ).returncode


def main() -> int:
    if sys.platform != "darwin" or not sys.stdin.isatty() or sys.argv[1:] not in ([], ["--scoped"]):
        print("Use an interactive macOS terminal. Optional flag: --scoped")
        return 2
    print("Opening the Gemini Keychain item once…", flush=True)
    try:
        key = load_key(scoped=bool(sys.argv[1:]))
    except (ValueError, OSError, subprocess.SubprocessError):
        print("Keychain unavailable or destination mismatch. No model call.")
        return 1
    while True:
        print(
            "READY  check (11+3+3) / follow (3) / quit   ·   paid Gemini calls",
            flush=True,
        )
        if not select.select([sys.stdin], [], [], IDLE_SECONDS)[0]:
            return 0
        line = sys.stdin.readline()
        if not line or line.strip() == "quit":
            return 0
        if line.strip() in {"check", "follow"}:
            try:
                print("SUITE_EXIT", run_suite(key, line.strip()), flush=True)
            except (OSError, subprocess.SubprocessError):
                print("Worker failed or timed out. No automatic retry.")


if __name__ == "__main__":
    try:
        sys.exit(main())
    except KeyboardInterrupt:
        sys.exit(130)
