"""Pure, deterministic statistics over numeric, same-window observations."""

from alder.contracts.enums import GroupBy
from alder.contracts.tasks import Metric, Observation


def compare(rows: tuple[Observation, ...], dimension: GroupBy) -> tuple[Metric, ...]:
    peak = max(row.likes for row in rows)
    unique = len(rows) > 1 and sum(row.likes == peak for row in rows) == 1
    result: list[Metric] = []
    for exclude in (False, True) if unique else (False,):
        groups: dict[int, list[int]] = {}
        for index, row in enumerate(rows):
            if exclude and row.likes == peak:
                continue
            group = row.account if dimension == GroupBy.ACCOUNT else row.topic
            groups.setdefault(group, []).append(index)
        for key, indices in groups.items():
            indices.sort(key=lambda i: rows[i].likes)
            left = indices[(len(indices) - 1) // 2]
            right = indices[len(indices) // 2]
            result.append(
                Metric(
                    dimension=dimension,
                    excluded=exclude,
                    group=key,
                    count=len(indices),
                    median=(rows[left].likes + rows[right].likes) / 2,
                    left=left,
                    right=right,
                )
            )
    return tuple(result)
