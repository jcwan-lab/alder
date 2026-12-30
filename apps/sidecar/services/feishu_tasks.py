"""Allowlisted draft goals. No incoming text becomes a persistent task title."""

from dataclasses import dataclass

from alder.contracts.feishu import TaskKind


@dataclass(frozen=True)
class Template:
    goal: str
    instructions: str
    zh: str


TEMPLATES: dict[TaskKind, Template] = {
    "general": Template(
        "飞书 · 工作任务 / Feishu task",
        "Outline the requested deliverable, missing information and next steps.",
        "梳理交付目标、信息缺口和下一步。",
    ),
    "investigation": Template(
        "飞书 · 问题排查 / Feishu investigation",
        "Separate symptoms from hypotheses. Suggest checks and evidence needed to verify each cause.",
        "区分现象与原因假设，列出验证步骤和所需证据。",
    ),
    "research": Template(
        "飞书 · 调研分析 / Feishu research",
        "Compare options, trade-offs and evidence gaps. Do not invent findings or sources.",
        "比较可选方案、取舍与证据缺口，不编造结论或来源。",
    ),
    "planning": Template(
        "飞书 · 方案规划 / Feishu planning",
        "Propose steps, dependencies, risks and decisions. Do not commit on anyone's behalf.",
        "列出步骤、依赖、风险和待确认的决定。",
    ),
    "writing": Template(
        "飞书 · 内容起草 / Feishu writing",
        "Draft the requested text using supplied facts. Mark missing details explicitly.",
        "依据已有事实起草内容，标明待补充的信息。",
    ),
    "review": Template(
        "飞书 · 评审准备 / Feishu review",
        "Draft a review checklist, missing inputs and next decision.",
        "准备评审清单，列出材料缺口与待决定事项。",
    ),
}


def template_for(goal: str) -> Template:
    return next((t for t in TEMPLATES.values() if goal == t.goal), TEMPLATES["general"])
