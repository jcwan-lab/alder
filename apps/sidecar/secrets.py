"""Display helpers only. The native host manages credentials in macOS Keychain."""


def mask_api_key(raw_key: str | None) -> str | None:
    if not raw_key:
        return None
    if len(raw_key) <= 8:
        return "****"
    return f"{raw_key[:3]}****{raw_key[-4:]}"
