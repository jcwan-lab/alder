import pytest

from alder.contracts.model_options import Selection
from alder.contracts.settings import LocalModel
from alder.models.local_chat import LocalChat, ModelUnavailable
from apps.sidecar.schemas.conversations import SendMessage
from apps.sidecar.services.conversations import SelectionInvalid, SessionExpired
from apps.sidecar.services.model_sessions import ModelSessions


def test_provider_catalog_isolation_and_refresh(monkeypatch: pytest.MonkeyPatch) -> None:
    calls: list[str] = []

    def response(
        self: LocalChat,
        method: str,
        path: str,
        *,
        params: dict[str, str] | None = None,
        payload: dict[str, object] | None = None,
    ) -> bytes:
        assert isinstance(self.server, LocalModel)
        if method == "GET":
            assert path == "/models"
            calls.append(self.server.provider)
            return b'{"data":[{"id":"org/model:7b"},{"id":"test:cloud"}]}'
        if self.server.model == "failed":
            raise ModelUnavailable
        return (
            b'{"choices":[{"message":{"role":"assistant","content":"ok"},"finish_reason":"stop"}]}'
        )

    monkeypatch.setattr(LocalChat, "_request", response)
    pool = ModelSessions()
    a = LocalModel(provider="Ollama", endpoint="http://localhost:11434", model="alpha")
    b = LocalModel(provider="vLLM", endpoint="http://localhost:8100", model="beta")
    first = pool.connect(a).session
    second = pool.connect(b).session
    try:
        original = pool.get(first).discover(first)
        other = pool.get(second).discover(second)
        fresh = pool.get(first).discover(first)
        assert calls == ["Ollama", "vLLM", "Ollama"]
        assert [e.model for e in fresh.models] == ["org/model:7b"]

        def request(revision: str) -> SendMessage:
            return SendMessage(
                session=first,
                conversation_id="c" * 32,
                turn=1,
                text="test",
                selection=Selection(revision=revision, model="org/model:7b"),
            )

        renewed = pool.get(first).discover(first, renew=fresh.revision)
        assert renewed.revision == fresh.revision
        for revision in (original.revision, other.revision):
            with pytest.raises(SelectionInvalid):
                pool.get(first).send(request(revision))
        assert pool.get(first).send(request(fresh.revision)).text == "ok"
        with pytest.raises(ModelUnavailable):
            pool.connect(a.model_copy(update={"model": "failed"}))
        pool.disconnect(second)
        with pytest.raises(SessionExpired):
            pool.get(second)
        assert pool.get(first).discover(first).session == first
        pool.connect(a)
        with pytest.raises(SessionExpired):
            pool.get(first)
    finally:
        pool.disconnect()
