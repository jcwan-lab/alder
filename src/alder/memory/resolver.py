"""Resolve proposals against this project's current profile, never against global history."""

import re
import unicodedata

from alder.contracts.memory import Annotation, Change, Proposal, Topic

from .policy import TOPICS


def normalized(value: str) -> str:
    value = unicodedata.normalize("NFKC", value).casefold().strip()
    value = re.sub(r"^(?:(?:我的目标|项目目标|目标)(?:是|为|:)|(?:my|our) goal is\s+)", "", value)
    return value.rstrip("。.! ").strip()


def equivalent(old: str, new: str) -> bool:
    # Only allow bounded paraphrases. Unmatched objects, units and polarity stay visible.
    def canonical(value: str) -> str:
        value = normalized(value).replace("每星期", "每周")
        value = re.sub(r"(每[周月天])(?:发布|发|更新)(?=[一二三四五六七八九十两\d])", r"\1", value)
        value = re.sub(r"\bper week\b", "weekly", value)
        value = re.sub(r"^(?:以后请?|回答时请?|请)(?=先|优先)", "", value)
        value = re.sub(r"^(?:先给(?:我)?|先说|先讲|优先给出)(?=结论|要点|摘要)", "先给", value)
        value = re.sub(
            r"^(?:please |i prefer (?:you )?)?(?:start with|lead with|begin with) ",
            "start with ",
            value,
        )
        return value

    return canonical(old) == canonical(new)


def resolve(
    items: tuple[Annotation, ...], current: dict[Topic, str | None]
) -> tuple[Proposal, ...]:
    proposals = []
    for field in TOPICS:
        group = [item for item in items if item.field == field]
        if len(group) != 1:
            continue
        item = group[0]
        quote = item.quote
        old = current.get(field)
        relation: Change = "new"
        value = quote
        if old:
            # Already accepted supplements are part of the complete stored field.
            parts = [old, *re.split(r"[；;。]|(?<=\.)\s+", old)]
            if any(
                normalized(part) == normalized(quote)
                or (item.relation == "duplicate" and equivalent(part, quote))
                for part in parts
            ):
                continue
            relation = "unknown"
            if item.relation == "supplement":
                relation = "supplement"
                value = old + (" " if old.endswith(("。", ".", "!", "！")) else "；") + quote
            elif item.relation == "conflict":
                relation = "conflict"
        proposals.append(
            Proposal(field=field, quote=quote, previous=old, value=value, relation=relation)
        )
    return tuple(proposals)
