"""Typed, synchronous read ports. Only the sidecar knows their implementations."""

from collections.abc import Callable

from alder.contracts.base import Contract
from alder.contracts.tool_calling import Binding, ReadPolicy

from .registry import ReadResult, Registry


def register_read[A: Contract, R: Contract](
    registry: Registry,
    name: str,
    description: str,
    permission: str,
    inputs: type[A],
    outputs: type[R],
    read: Callable[[A], ReadResult[R]],
    share: frozenset[str] = frozenset(),
    *,
    local_slot: str | None = None,
) -> None:
    async def invoke(scope: Binding, args: A) -> ReadResult[R]:
        return read(args)

    registry.register(
        ReadPolicy(
            name=name,
            version=1,
            access="read",
            description=description,
            purpose="project_chat",
            permission=permission,
            max_bytes=24576,
        ),
        inputs,
        outputs,
        invoke,
        share_fields=share,
        local_slot=local_slot,
    )
