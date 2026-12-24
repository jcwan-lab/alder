"""Admission control for background runs. The owner commits state at safe boundaries."""

from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from threading import BoundedSemaphore


class Busy(Exception):
    """The caller can retry admission with the same idempotency key."""


class Scheduler:
    def __init__(self, workers: int = 2, backlog: int = 8) -> None:
        self._slots = BoundedSemaphore(workers + backlog)
        self._pool = ThreadPoolExecutor(max_workers=workers, thread_name_prefix="alder-run")

    def submit(self, work: Callable[[], None]) -> None:
        if not self._slots.acquire(blocking=False):
            raise Busy
        try:
            future = self._pool.submit(work)
        except Exception:
            self._slots.release()
            raise
        future.add_done_callback(lambda _: self._slots.release())

    def shutdown(self) -> None:
        self._pool.shutdown(wait=True, cancel_futures=True)
