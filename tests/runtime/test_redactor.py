from packages.runtime.redactor import LocalRedactor


def test_sensitive_types_and_stable_local_counts() -> None:
    redactor = LocalRedactor()
    sample = (
        "Hotel 2026-12-06 85.00 13800000000 13800000000 test@example.invalid "
        "4111111111111111 11010519491231002X 税号：91310000TEST000001"
    )
    result = redactor.redact(sample)
    assert result.text == (
        "Hotel 2026-12-06 85.00 [PHONE_1] [PHONE_1] [EMAIL_1] "
        "[BANK_CARD_1] [ID_CARD_1] 税号：[TAX_ID_1]"
    )
    assert {r.entity_type: r.count for r in result.records} == {
        "PHONE": 2,
        "EMAIL": 1,
        "BANK_CARD": 1,
        "ID_CARD": 1,
        "TAX_ID": 1,
    }
    assert redactor.redact("13900000000 13800000000").text == "[PHONE_2] [PHONE_1]"
    assert LocalRedactor().redact("13900000000").text == "[PHONE_1]"


def test_checksums_and_numeric_boundaries() -> None:
    text = "4111111111111112 110105194912310021 20261380000000000000 2026-12-01 19.95"
    assert LocalRedactor().redact(text).text == text


def test_cutoff_does_not_reveal_prefix_or_lookahead() -> None:
    result = LocalRedactor().redact("x 13800000000 secret", limit=7)
    assert "138" not in result.text
    assert len(result.text) <= 7 and "secret" not in result.text
