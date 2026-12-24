"""Desktop chat data. Server-owned history cannot be supplied by the client."""

from typing import Annotated, Literal, Self

from pydantic import Field, StrictBool, field_validator, model_validator

from alder.contracts.base import Contract

Token = Annotated[str, Field(pattern=r"^[0-9a-f]{32}$")]
Turn = Annotated[int, Field(strict=True, ge=1, le=1_000_000)]


class Connected(Contract):
    session: Token


class Disconnected(Contract):
    disconnected: Literal[True] = True


class SendMessage(Contract):
    request_id: Token | None = None
    one_shot: StrictBool = False
    workspace_review: StrictBool = False
    session: Token
    conversation_id: Token
    turn: Turn
    text: str = Field(min_length=1, max_length=3000, pattern=r"\S")

    @model_validator(mode="after")
    def validate_one_shot(self) -> Self:
        if self.workspace_review and not self.one_shot:
            raise ValueError("Workspace reviews must be isolated")
        if self.one_shot and (self.turn != 1 or self.request_id is not None):
            raise ValueError("One-shot requests cannot continue or save a chat")
        return self

    @field_validator("text")
    @classmethod
    def visible_text(cls, value: str) -> str:
        if any(ord(c) < 32 and c not in "\r\n\t" for c in value):
            raise ValueError("Unexpected control character")
        return value


class Answer(Contract):
    conversation_id: Token
    turn: Turn
    text: str = Field(min_length=1, max_length=4096, pattern=r"\S")
