"""Keep a separate authenticated client, catalog and chat state per provider."""

from threading import Lock

from alder.contracts.settings import ChatModelConfig
from apps.sidecar.schemas.conversations import Connected, Disconnected

from .conversations import Conversations, SessionExpired


class ModelSessions:
    def __init__(self) -> None:
        self._lock = Lock()
        self._sessions: dict[str, Conversations] = {}
        self._providers: dict[str, str] = {}

    def connect(self, config: ChatModelConfig, *, restore: bool = False) -> Connected:
        # Only the serialized control lane mutates connections. A failed test
        # must leave all previously authorized clients intact.
        candidate = Conversations()
        result = candidate.connect(config, restore=restore)
        with self._lock:
            old = self._providers.get(config.provider)
            previous = self._sessions.pop(old, None) if old else None
            self._providers[config.provider] = result.session
            self._sessions[result.session] = candidate
        if previous:
            previous.disconnect()
        return result

    def get(self, session: str) -> Conversations:
        with self._lock:
            client = self._sessions.get(session)
        if not client:
            raise SessionExpired
        return client

    def forget(self, conversation_id: str) -> None:
        with self._lock:
            for client in self._sessions.values():
                client.forget(conversation_id)

    def disconnect(self, session: str | None = None) -> Disconnected:
        with self._lock:
            ids = [session] if session else list(self._sessions)
            clients = [self._sessions.pop(s) for s in ids if s in self._sessions]
            self._providers = {p: s for p, s in self._providers.items() if s not in ids}
        for client in clients:
            client.disconnect()
        return Disconnected()
