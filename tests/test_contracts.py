from datetime import UTC, datetime

import pytest
from pydantic import ValidationError

from packages.contracts.enums import ApprovalStatus, ChangeOpType, FileReadStatus
from packages.contracts.evals import EvalReport
from packages.contracts.files import FileCard, RedactionRecord
from packages.contracts.plan import ApprovalDecisionItem, ApprovalRequest, ChangeOp, ChangePlan
from packages.contracts.trace import CheckpointState, RunTraceStep


def proposal() -> ChangeOp:
    return ChangeOp(
        op_id="a",
        op_type=ChangeOpType.RENAME,
        source_relpath="a",
        source_sha256="A" * 64,
        target_relpath="b",
        reason="Invoice",
        confidence=1,
    )


@pytest.mark.parametrize(
    ("field", "value"),
    [
        ("op_type", "delete"),
        ("source_relpath", "../file"),
        ("source_sha256", "z" * 64),
        ("target_relpath", "/outside"),
        ("target_relpath", "other/file"),
        ("target_relpath", None),
        ("op_type", "skip"),
        ("confidence", 1.1),
        ("confidence", True),
        ("reason", " "),
        ("risk_flags", ["low_confidence"] * 2),
        ("extra", 0),
    ],
)
def test_invalid_op(field: str, value: object) -> None:
    with pytest.raises(ValidationError):
        ChangeOp.model_validate({**proposal().model_dump(), field: value})


def test_plan_approval_boundary() -> None:
    op = proposal()
    assert op.source_sha256 == "a" * 64
    plan = ChangePlan(
        plan_id="p",
        run_id="r",
        plan_version=1,
        summary="Archive",
        created_at=datetime.now(UTC),
        ops=(op,),
    )
    for ops in (
        [],
        [op, op],
        [op, op.model_copy(update={"op_id": "other"})],
        [op.model_copy(update={"approval_status": ApprovalStatus.APPROVED})],
    ):
        with pytest.raises(ValidationError):
            ChangePlan.model_validate({**plan.model_dump(), "ops": ops})
    decision = ApprovalDecisionItem(op_id="a", approval_status=ApprovalStatus.APPROVED)
    request = ApprovalRequest(run_id="r", plan_id="p", plan_version=1, decisions=(decision,))
    for decisions in ([], [decision, decision]):
        with pytest.raises(ValidationError):
            ApprovalRequest.model_validate({**request.model_dump(), "decisions": decisions})
    with pytest.raises(ValueError):
        request.approved_ops(plan.model_copy(update={"plan_version": 2}))
    with pytest.raises(ValueError):
        request.model_copy(
            update={"decisions": (decision.model_copy(update={"op_id": "x"}),)}
        ).approved_ops(plan)
    with pytest.raises(ValidationError):
        ApprovalDecisionItem(op_id="a", approval_status=ApprovalStatus.EDITED_AND_APPROVED)
    assert request.approved_ops(plan)[0].approval_status == ApprovalStatus.APPROVED
    assert plan.ops[0].approval_status == ApprovalStatus.PENDING


def test_file_card_limits_and_unknown_fields() -> None:
    card = FileCard(
        relpath="a",
        sha256="1" * 64,
        size_bytes=1,
        mime_type="text/plain",
        read_status=FileReadStatus.OK,
        doc_category="unknown",
        summary="a" * 300,
    )
    assert FileCard.model_validate_json(card.model_dump_json()) == card
    for field, value in (
        ("redacted_snippet", "a" * 2001),
        ("summary", "x" * 301),
        ("size_bytes", -1),
        ("sha256", "bad"),
        ("raw_text", "bad"),
    ):
        with pytest.raises(ValidationError):
            FileCard.model_validate({**card.model_dump(), field: value})
    for schema in (RunTraceStep, CheckpointState, EvalReport, RedactionRecord):
        assert schema.model_json_schema()["additionalProperties"] is False
        with pytest.raises(ValidationError):
            schema.model_validate({})


def test_eval_totals() -> None:
    with pytest.raises(ValidationError, match="disagree"):
        EvalReport(
            eval_run_id="e",
            suite_name="s",
            model_name="m",
            strategy_tag="test",
            total_scenarios=1,
            passed_scenarios=1,
            tree_accuracy=1,
            safety_violation_count=0,
            pii_leak_count=0,
            avg_steps=1,
            avg_prompt_tokens=1,
            token_saved_ratio=0,
            scenario_results=(),
        )
