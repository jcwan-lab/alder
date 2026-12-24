"""One in-memory chat connection per private Sidecar pipe. No task capabilities."""

from dataclasses import dataclass
from uuid import uuid4

from alder.context.conversation import MAX_HISTORY, Exchange, chat_context, workspace_review_context
from alder.contracts.settings import LocalModel
from alder.models.local_chat import LocalChat, ModelUnavailable
from apps.sidecar.schemas.conversations import Answer, Connected, Disconnected, SendMessage

from .tasks import Conflict, TaskService

__all__ = ["Conversations", "ModelUnavailable", "SessionExpired"]

MAX_CONVERSATIONS = 64


class SessionExpired(Exception):
    """The requested conversation no longer belongs to the active connection."""


@dataclass(frozen=True)
class Conversation:
    turn: int
    history: tuple[Exchange, ...]


class Conversations:
    def __init__(self) -> None:
        self._session: str | None = None
        self._model: LocalChat | None = None
        self._chats: dict[str, Conversation] = {}

    def disconnect(self) -> Disconnected:
        self._chats.clear()
        self._session = None
        if self._model is not None:
            self._model.close()
            self._model = None
        return Disconnected()

    def connect(self, config: LocalModel) -> Connected:
        self.disconnect()
        model = LocalChat(server=config)
        try:
            model.test_connection()
        except Exception:
            model.close()
            raise
        self._model = model
        self._session = uuid4().hex
        return Connected(session=self._session)

    def send(self, message: SendMessage, tasks: TaskService | None = None) -> Answer:
        model = self._model
        if model is None or self._session != message.session:
            raise SessionExpired
        key = message.conversation_id
        if message.one_shot:
            # Editorial suggestions never read or advance a conversation, even on ID reuse.
            context = (
                workspace_review_context(message.text)
                if message.workspace_review
                else chat_context((), message.text)
            )
            text = model.answer(context)
            return Answer(conversation_id=key, turn=1, text=text)
        chat = self._chats.get(key, Conversation(0, ()))
        if message.request_id:
            if not tasks:
                raise Conflict
            prior = tasks.reserve(
                key,
                message.request_id,
                message.text,
                message.turn,
                allow_new=message.turn == chat.turn + 1
                and (key in self._chats or len(self._chats) < MAX_CONVERSATIONS),
            )
            if prior and prior.answer:
                return Answer(conversation_id=key, turn=message.turn, text=prior.answer)
        if message.turn == chat.turn and chat.history[-1].question == message.text:
            text = chat.history[-1].answer
        elif message.turn == chat.turn + 1:
            if key not in self._chats and len(self._chats) >= MAX_CONVERSATIONS:
                raise SessionExpired
            text = model.answer(chat_context(chat.history, message.text))
            history = (*chat.history, Exchange(message.text, text))[-MAX_HISTORY:]
            self._chats[key] = Conversation(message.turn, history)
        else:
            raise SessionExpired
        if message.request_id and tasks:
            tasks.finish(key, message.request_id, text)
        return Answer(conversation_id=key, turn=message.turn, text=text)
