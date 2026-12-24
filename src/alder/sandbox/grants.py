"""Live inspection authority. Only trusted services retain this object."""

from threading import Event

from alder.contracts.sandbox import Reader, ReadScope

from .filesystem import FileReader


class ReadGrant:
    def __init__(self, scope: ReadScope) -> None:
        self._scope = scope
        self._revoked = Event()
        self._reader = FileReader(scope.root, self._revoked.is_set)

    def bind(self, scope: ReadScope) -> Reader:
        if scope != self._scope:
            raise PermissionError("Inspection scope changed")
        self._reader.check_access()
        return self._reader

    def revoke(self) -> None:
        self._revoked.set()
