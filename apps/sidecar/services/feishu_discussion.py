"""Apply one classification's extractive summary edits to verified sources only."""

from dataclasses import dataclass

from alder.contracts.work import Discussion, DiscussionPoint

from . import feishu_intent as intent
from .feishu import Pending


@dataclass(frozen=True)
class Evidence:
    message: Pending
    excerpt: str


class UnverifiedNote(ValueError):
    """No part of a rejected batch may affect the saved discussion."""


def merge(
    owner: str,
    message: Pending,
    edits: tuple[intent.Edit, ...],
    *,
    previous: Discussion | None = None,
    background: dict[int, Evidence] | None = None,
) -> Discussion:
    locator = message.locator(owner)
    if previous and (
        previous.through.chat != locator.chat or previous.through.created > locator.created
    ):
        raise UnverifiedNote
    points = list(previous.points) if previous else []
    original_size = len(points)
    replaced: set[int] = set()
    sources = {0: Evidence(message, intent.clean(message))}
    if background:
        sources.update(background)
    for edit in edits:
        source = sources.get(edit.source)
        if not source or source.message.chat_id != message.chat_id:
            raise UnverifiedNote
        if not edit.text.strip() or edit.text not in source.excerpt:
            raise UnverifiedNote
        if edit.kind == "decision" and any(q in source.excerpt for q in ("?", "？")):
            raise UnverifiedNote
        if edit.kind == "goal" and (edit.source or previous):
            raise UnverifiedNote
        point = DiscussionPoint(
            kind=edit.kind,
            text=edit.text,
            source=source.message.locator(owner),
            from_self=source.message.from_self,
        )
        if edit.replace is not None:
            index = edit.replace - 1
            if (
                index >= original_size
                or index in replaced
                or points[index].kind == "goal"
                or edit.kind == "conflict"
            ):
                raise UnverifiedNote
            replaced.add(index)
            if points[index].kind != point.kind or points[index].text != point.text:
                points[index] = point
        elif edit.kind == "withdrawn":
            raise UnverifiedNote
        elif not any(old.kind == point.kind and old.text == point.text for old in points):
            points.append(point)
    if len(points) > 16 or sum(p.kind == "goal" for p in points) != 1:
        raise UnverifiedNote
    if not previous:
        return Discussion(through=locator, points=tuple(points))
    changed = tuple(points) != previous.points
    # Brainstorming alone is useful in the summary but does not justify another paid call.
    material = changed and (
        any(points[i] != previous.points[i] for i in replaced)
        or any(
            p.kind in ("fact", "decision", "constraint", "conflict") for p in points[original_size:]
        )
    )
    events = previous.changed_events
    if material:
        active = {point.source.event for point in points}
        events = tuple(e for e in events if previous.draft_pending and e in active) + (
            locator.event,
        )
    return Discussion(
        through=locator,
        points=tuple(points),
        draft_pending=material or previous.draft_pending,
        updated_at_ms=previous.updated_at_ms,
        changed_events=events,
    )
