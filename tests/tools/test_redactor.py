from alder.tools.redactor import LocalRedactor

PHONE = "138" + "0" * 8
OTHER_PHONE = "139" + "0" * 8
# Unassigned region, valid date. X is the valid check digit for this fixture.
ID_PREFIX = "000000" + "20000101" + "003"


def test_sensitive_types_and_stable_local_counts() -> None:
    redactor = LocalRedactor()
    sample = (
        f"Hotel 2026-12-06 85.00 {PHONE} {PHONE} test@example.invalid "
        f"{'0' * 14}18 {ID_PREFIX}X 税号：00000000TEST000001"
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
    assert redactor.redact(f"{OTHER_PHONE} {PHONE}").text == "[PHONE_2] [PHONE_1]"
    assert LocalRedactor().redact(OTHER_PHONE).text == "[PHONE_1]"


def test_checksums_and_numeric_boundaries() -> None:
    text = f"{'0' * 14}19 {ID_PREFIX}0 2026{PHONE}00000 2026-12-01 19.95"
    assert LocalRedactor().redact(text).text == text


def test_cutoff_does_not_reveal_prefix_or_lookahead() -> None:
    result = LocalRedactor().redact(f"x {PHONE} secret", limit=7)
    assert "138" not in result.text
    assert len(result.text) <= 7 and "secret" not in result.text
