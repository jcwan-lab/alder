"""Modular immutable settings loaded from environment variables (M4 target)."""

from dataclasses import dataclass
from functools import lru_cache
import os
from pathlib import Path


@dataclass(frozen=True)
class DatabaseSettings:
    data_dir: Path
    database_url: str

    @property
    def backend(self) -> str:
        return "postgresql" if self.database_url.startswith("postgresql") else "sqlite"


@dataclass(frozen=True)
class RuntimeDefaults:
    max_steps: int
    max_snippet_chars: int
    pii_redaction_enabled: bool


@dataclass(frozen=True)
class AppSettings:
    api_host: str
    api_port: int
    database: DatabaseSettings
    runtime_defaults: RuntimeDefaults


@lru_cache(maxsize=1)
def get_settings() -> AppSettings:
    data_dir = Path(os.environ.get("ALDER_DATA_DIR", "~/.alder")).expanduser()
    default_db = f"sqlite:///{data_dir / 'alder.db'}"
    return AppSettings(
        api_host=os.environ.get("ALDER_API_HOST", "127.0.0.1"),
        api_port=int(os.environ.get("ALDER_API_PORT", "8765")),
        database=DatabaseSettings(
            data_dir=data_dir,
            database_url=os.environ.get("ALDER_DATABASE_URL", default_db),
        ),
        runtime_defaults=RuntimeDefaults(
            max_steps=int(os.environ.get("ALDER_DEFAULT_MAX_STEPS", "20")),
            max_snippet_chars=int(os.environ.get("ALDER_DEFAULT_MAX_SNIPPET_CHARS", "2000")),
            pii_redaction_enabled=os.environ.get("ALDER_DEFAULT_PII_REDACTION", "true").lower()
            == "true",
        ),
    )
