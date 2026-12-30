"""One ephemeral turn. No model, tool, storage or conversation implementation imports."""

import asyncio
from collections.abc import Awaitable, Callable
from time import monotonic

from alder.contracts.tool_calling import Binding, Interrupted, Limits, Stop, Usage


class Turn:
    def __init__(
        self,
        binding: Binding,
        current: Callable[[], Binding | None],
        limits: Limits,
        cancel: asyncio.Event,
    ) -> None:
        self.binding = binding
        self.current = current
        self.cancel = cancel
        self.limits = limits
        self.started = monotonic()
        self.requests = self.calls = self.result_bytes = self.reserved = 0

    def check(self) -> None:
        if self.cancel.is_set():
            raise Interrupted(Stop.CANCELLED)
        if monotonic() - self.started >= self.limits.seconds:
            raise Interrupted(Stop.LIMIT)
        live = self.current()
        if live is None:
            raise Interrupted(Stop.DENIED)
        if live != self.binding:
            raise Interrupted(Stop.STALE)

    def reserve(self, input_tokens: int) -> None:
        self.check()
        total = self.reserved + input_tokens + self.limits.output_reserve
        if self.requests >= self.limits.requests or total > self.limits.token_budget:
            raise Interrupted(Stop.LIMIT)
        self.requests += 1
        self.reserved = total

    def record(self, size: int) -> None:
        if self.result_bytes + size > self.limits.result_bytes:
            raise Interrupted(Stop.LIMIT)
        self.result_bytes += size

    async def wait[T](self, operation: Callable[[], Awaitable[T]]) -> T:
        """Interrupt cooperative async I/O, discarding replies after cancellation or revocation."""
        self.check()

        async def guarded() -> T:
            self.check()
            return await operation()

        job = asyncio.create_task(guarded())
        cancelled = asyncio.create_task(self.cancel.wait())
        try:
            done, _ = await asyncio.wait(
                (job, cancelled),
                timeout=max(0, self.limits.seconds - (monotonic() - self.started)),
                return_when=asyncio.FIRST_COMPLETED,
            )
            self.check()
            if job not in done:
                raise Interrupted(Stop.LIMIT)
            return job.result()
        finally:
            job.cancel()
            cancelled.cancel()
            await asyncio.gather(job, cancelled, return_exceptions=True)

    def usage(self) -> Usage:
        return Usage(
            requests=self.requests,
            calls=self.calls,
            result_bytes=self.result_bytes,
            reserved_tokens=self.reserved,
            elapsed_ms=int((monotonic() - self.started) * 1000),
        )
