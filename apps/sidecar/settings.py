"""Process-local defaults. Persistent user preferences are introduced in M4."""

from dataclasses import dataclass
from pathlib import Path


@dataclass(frozen=True)
class AppSettings:
    data_dir: Path
    max_steps: int = 20
    max_snippet_chars: int = 2000
    pii_redaction_enabled: bool = True

    @property
    def journal_path(self) -> Path:
        return self.data_dir / "undo.sqlite3"
