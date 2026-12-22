"""Local PII redactor applied before any file snippet enters LLM context (M2 target)."""


class LocalRedactor:
    """Replaces ID cards, phone numbers, bank cards, emails, and tax IDs with placeholders."""

    def redact(self, text: str) -> tuple[str, list[dict[str, object]]]:
        raise NotImplementedError("LocalRedactor.redact is scheduled for M2")
