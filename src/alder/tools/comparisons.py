"""Separate incompatible conditions. No cross-unit ranking or inferred causality."""

from collections import defaultdict

from alder.contracts.enums import StudyGoal
from alder.contracts.tasks import Difference, Measurement


def examples(goal: StudyGoal) -> tuple[Measurement, ...]:
    a, b, c, d, e = {
        StudyGoal.MODELS: (82, 85, 91, 120, 145),
        StudyGoal.PRODUCTS: (49, 39, 25, 20, 15),
        StudyGoal.INDUSTRY: (120, 135, 160, 12, 16),
        StudyGoal.TECHNOLOGY: (100, 75, 52, 512, 640),
    }[goal]
    return (
        Measurement(0, 0, 0, 0, a * 10000),
        Measurement(1, 0, 0, 0, b * 10000),
        Measurement(2, 0, 0, 1, c * 10000),
        Measurement(0, 1, 1, 0, d * 10000),
        Measurement(1, 1, 1, 0, e * 10000),
    )


def differences(items: tuple[Measurement, ...]) -> tuple[Difference, ...]:
    groups: dict[tuple[int, int, int], list[int]] = defaultdict(list)
    for index, item in enumerate(items):
        groups[item.metric, item.unit, item.context].append(index)
    result: list[Difference] = []
    for index, item in enumerate(items):
        indices = groups[item.metric, item.unit, item.context]
        base = indices[0] if len(indices) > 1 else None
        result.append(
            Difference(
                index=index,
                baseline=base,
                delta=item.value - items[base].value if base is not None else None,
            )
        )
    return tuple(result)
