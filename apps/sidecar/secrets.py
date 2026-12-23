"""Local API key persistence (~/.alder/secrets.json with 0o600 permissions) and masking (M4 target)."""


def mask_api_key(raw_key: str | None) -> str | None:
    if not raw_key:
        return None
    if len(raw_key) <= 8:
        return "****"
    return f"{raw_key[:3]}****{raw_key[-4:]}"
