"""One native control decision, before any project data can be read."""

from typing import Literal, Self

from pydantic import Field, model_validator

from alder.contracts.base import Contract
from alder.contracts.tool_calling import SELECT_EVIDENCE, Definition, Interrupted, Stop, ToolCall
from alder.tools.registry import BoundTools

Source = Literal["repository_files", "research_runs", "project_profile"]
_PERMISSIONS: dict[Source, str] = {
    "repository_files": "workspace",
    "research_runs": "progress",
    "project_profile": "profile",
}


class EvidenceChoice(Contract):
    source: Source
    also: list[Source] = Field(default_factory=list, max_length=2)

    @model_validator(mode="after")
    def distinct(self) -> Self:
        if self.source in self.also or len(set(self.also)) != len(self.also):
            raise ValueError("Repeated source")
        return self


def selection_definition(tools: BoundTools) -> Definition:
    """Advertise only the source families enabled for this binding."""
    allowed = tools.permissions
    options = [name for name, permission in _PERMISSIONS.items() if permission in allowed]
    if not options:
        raise Interrupted(Stop.DENIED)
    schema = EvidenceChoice.model_json_schema()
    fields = schema["properties"]
    fields["source"]["enum"] = options
    if len(options) == 1:
        fields.pop("also")
    else:
        fields["also"] = {
            "type": "array",
            "items": {"type": "string", "enum": options},
            "maxItems": len(options) - 1,
            "description": "Omit for a single topic. Only additional, distinct sources.",
        }
    return Definition(
        name=SELECT_EVIDENCE,
        description=(
            "Select a source before reading. Use the exact enum. "
            "Implementation or files = repository_files. "
            "Research task history = research_runs. Background or goals = project_profile. "
            "No filters or IDs at this step."
        ),
        parameters=schema,
    )


def select_tools(tools: BoundTools, calls: tuple[ToolCall, ...]) -> BoundTools:
    if len(calls) != 1 or calls[0].name != SELECT_EVIDENCE:
        raise Interrupted(Stop.INVALID)
    choice = EvidenceChoice.model_validate(calls[0].arguments, strict=True)
    permissions = frozenset(_PERMISSIONS[source] for source in (choice.source, *choice.also))
    return tools.restrict(permissions)
