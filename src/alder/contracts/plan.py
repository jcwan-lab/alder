"""Proposals and human decisions have separate input schemas."""

from pathlib import PurePosixPath
from typing import Self

from pydantic import AwareDatetime, Field, model_validator

from .base import Contract, Positive, Ratio, RelPath, Sha256, Text
from .enums import ApprovalStatus, ChangeOpType, RiskFlag


class ChangeOp(Contract):
    op_id: Text
    op_type: ChangeOpType
    source_relpath: RelPath
    source_sha256: Sha256
    target_relpath: RelPath | None = None
    reason: Text
    confidence: Ratio
    risk_flags: tuple[RiskFlag, ...] = ()
    approval_status: ApprovalStatus = ApprovalStatus.PENDING

    @model_validator(mode="after")
    def check_target(self) -> Self:
        writes = self.op_type in (ChangeOpType.MOVE, ChangeOpType.RENAME)
        if writes != (self.target_relpath is not None):
            raise ValueError("Only move and rename require a target")
        if self.target_relpath is not None:
            if self.target_relpath == self.source_relpath:
                raise ValueError("Target must differ from source")
            if (
                self.op_type == ChangeOpType.RENAME
                and PurePosixPath(self.source_relpath).parent
                != PurePosixPath(self.target_relpath).parent
            ):
                raise ValueError("Rename must stay in the same directory")
        if len(set(self.risk_flags)) != len(self.risk_flags):
            raise ValueError("Repeated risk flag")
        return self


class ChangePlan(Contract):
    plan_id: Text
    run_id: Text
    plan_version: Positive
    summary: Text
    ops: tuple[ChangeOp, ...] = Field(min_length=1)
    created_at: AwareDatetime

    @model_validator(mode="after")
    def check_proposal(self) -> Self:
        if any(op.approval_status != ApprovalStatus.PENDING for op in self.ops):
            raise ValueError("Proposals cannot grant approval")
        if len({op.op_id for op in self.ops}) != len(self.ops) or len(
            {op.source_relpath for op in self.ops}
        ) != len(self.ops):
            raise ValueError("Operation IDs and sources must be unique")
        return self


class ApprovalDecisionItem(Contract):
    op_id: Text
    approval_status: ApprovalStatus
    edited_target_relpath: RelPath | None = None

    @model_validator(mode="after")
    def check_decision(self) -> Self:
        if self.approval_status == ApprovalStatus.PENDING:
            raise ValueError("A decision cannot be pending")
        edited = self.approval_status == ApprovalStatus.EDITED_AND_APPROVED
        if edited != (self.edited_target_relpath is not None):
            raise ValueError("An edited approval requires an explicit replacement target")
        return self


class ApprovalRequest(Contract):
    run_id: Text
    plan_id: Text
    plan_version: Positive
    decisions: tuple[ApprovalDecisionItem, ...] = Field(min_length=1)

    @model_validator(mode="after")
    def unique_decisions(self) -> Self:
        if len({item.op_id for item in self.decisions}) != len(self.decisions):
            raise ValueError("Duplicate approval decision")
        return self

    def approved_ops(self, plan: ChangePlan) -> tuple[ChangeOp, ...]:
        """Call with the stored plan. Omitted and rejected rows grant no permission."""
        plan = ChangePlan.model_validate(plan)
        if (self.run_id, self.plan_id, self.plan_version) != (
            plan.run_id,
            plan.plan_id,
            plan.plan_version,
        ):
            raise ValueError("Stale or unrelated approval")
        by_id = {item.op_id: item for item in self.decisions}
        if by_id.keys() - {op.op_id for op in plan.ops}:
            raise ValueError("Unknown operation")
        result: list[ChangeOp] = []
        for op in plan.ops:
            item = by_id.get(op.op_id)
            if item is None or item.approval_status == ApprovalStatus.REJECTED:
                continue
            if op.target_relpath is None:
                raise ValueError("Read-only rows cannot be approved for execution")
            result.append(
                ChangeOp.model_validate(
                    {
                        **op.model_dump(),
                        "approval_status": item.approval_status,
                        "target_relpath": item.edited_target_relpath or op.target_relpath,
                    }
                )
            )
        return tuple(result)
