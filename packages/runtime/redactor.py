"""Per-inspection redaction. Never persist the placeholder lookup table."""

import re
from collections import Counter
from dataclasses import dataclass
from datetime import date
from enum import StrEnum
from hashlib import sha256
from threading import Lock

from packages.contracts.files import RedactionRecord


class Entity(StrEnum):
    ID_CARD = "ID_CARD"
    BANK_CARD = "BANK_CARD"
    EMAIL = "EMAIL"
    PHONE = "PHONE"
    TAX_ID = "TAX_ID"


@dataclass(frozen=True)
class Redacted:
    text: str
    records: tuple[RedactionRecord, ...]


_PATTERN = re.compile(
    r"(?P<label>纳税人识别号|税号|tax\s*id)\s*[:：]?\s*"
    r"(?P<TAX_ID>[a-z0-9]{20}|[a-z0-9]{18}|[a-z0-9]{15})(?![a-z0-9])"
    r"|(?P<EMAIL>[a-z0-9._%+-]{1,64}@[a-z0-9.-]{1,253}\.[a-z]{2,63})"
    r"|(?<!\d)(?P<ID_CARD>\d{17}[0-9x])(?!\d)"
    r"|(?<!\d)(?P<BANK_CARD>\d{16,19})(?!\d)"
    r"|(?<!\d)(?P<PHONE>1[3-9]\d{9})(?!\d)",
    re.IGNORECASE | re.ASCII,
)


def _identity(value: str) -> bool:
    try:
        date.fromisoformat(value[6:14])
    except ValueError:
        return False
    weights = (7, 9, 10, 5, 8, 4, 2, 1, 6, 3, 7, 9, 10, 5, 8, 4, 2)
    total = sum(int(digit) * weight for digit, weight in zip(value[:-1], weights, strict=True))
    return "10X98765432"[total % 11] == value[-1].upper()


def _luhn(value: str) -> bool:
    if not value.isdecimal():
        return False
    total = 0
    for index, digit in enumerate(reversed(value)):
        number = int(digit) * (2 if index % 2 else 1)
        total += number if number < 10 else number - 9
    return total % 10 == 0


class LocalRedactor:
    def __init__(self) -> None:
        self._ids: dict[Entity, dict[bytes, int]] = {kind: {} for kind in Entity}
        self._lock = Lock()

    def redact(self, text: str, *, limit: int | None = None) -> Redacted:
        counts: Counter[Entity] = Counter()

        def replace(match: re.Match[str]) -> str:
            kind = Entity(match.lastgroup)
            value = match[kind]
            if kind == Entity.ID_CARD and not _identity(value):
                kind = Entity.BANK_CARD
            if kind == Entity.BANK_CARD and not _luhn(value):
                return value
            counts[kind] += 1
            ids = self._ids[kind]
            digest = sha256(value.encode()).digest()
            with self._lock:
                number = ids.setdefault(digest, len(ids) + 1)
            prefix = match[0][: -len(value)]
            return f"{prefix}[{kind}_{number}]"

        # Inspect beyond the output boundary, but never reveal the lookahead.
        if limit is not None:
            end = limit
            for match in _PATTERN.finditer(text):
                if match.start() < limit < match.end():
                    end = match.end()
                    break
            text = text[:end]
        return Redacted(
            text=_PATTERN.sub(replace, text)[:limit],
            records=tuple(RedactionRecord(entity_type=k, count=n) for k, n in counts.items()),
        )
