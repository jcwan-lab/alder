"""Bounded local excerpts for the workflow list. Never read the incoming message."""

import re

from alder.contracts.work import Discussion, Origin, Phase, PointKind, Record
from alder.tools.redactor import LocalRedactor

from .feishu_tasks import template_for

_PREFIX = re.compile(r"^\s*(?:#{1,6}\s+|>\s*|[-+*•]\s+|\d+[.)、]\s+)?")
_SECRET = re.compile(
    r"-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?(?:-----END [^-]*PRIVATE KEY-----|\Z)"
    r"""|(?:(?:authorization|api[_ -]?key|client[_ -]?secret|password|token|密钥|密码)["']?\s*[:=：]\s*"""
    r"""(?:bearer\s+)?|\bbearer\s+)(?:["'][^"'\n]+["']|[^\s，。；,;]+)"""
    r"|(?:sk-|ghp_|github_pat_|AIza|xox[baprs]-)[\w-]{8,}"
    r"|(?:https?://|/Users/|/home/)[^\s，。；]+",
    re.IGNORECASE,
)
_SECTION = re.compile(
    r"(?:事件预演|消息预演|评审准备|评审清单|草稿|摘要|背景|影响分析|变更内容|下一步|"
    r"event preview|review checklist|draft|summary|background|impact|next steps?)[:：]?$",
    re.IGNORECASE,
)


def _clean(text: str, redactor: LocalRedactor) -> str:
    safe = _SECRET.sub("[…]", text)
    safe = re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\u202a-\u202e\u2066-\u2069]", "", safe)
    return redactor.redact(safe).text


def excerpt(text: str) -> str | None:
    """Prefer a meaningful line over Markdown decoration or a generic heading."""
    clean = _clean(text, LocalRedactor())
    for line in clean.splitlines():
        if line.lstrip().startswith(("```", "~~~", "|")):
            continue
        line = _PREFIX.sub("", line).replace("**", "").strip(" `")
        line = " ".join(line.split())
        if not line or _SECTION.fullmatch(line):
            continue
        sentence = re.split(r"(?<=[。！？!?])|(?<=\.)\s+", line, maxsplit=1)[0]
        if len(sentence) > 96:
            return sentence[:95].rstrip() + "…"
        return sentence
    return None


def work_brief(record: Record) -> str | None:
    if record.phase == Phase.CANCELLED:
        return None
    if record.question:
        return excerpt(record.question)
    if record.phase == Phase.COMPLETED and record.delivery and record.delivery.draft:
        result = excerpt(record.delivery.draft)
        if result and result != record.goal:
            return result
    if record.origin == Origin.HUMAN:
        return excerpt(record.decision or record.acceptance)
    return excerpt(record.constraints) if record.constraints else None


_STATUS = {
    Phase.RUNNING: ("In progress", "处理中"),
    Phase.QUEUED: ("Queued", "排队中"),
    Phase.WAITING: ("Needs input", "待确认"),
    Phase.PAUSED: ("Paused", "已暂停"),
    Phase.BLOCKED: ("Waiting for dependencies", "等待依赖"),
    Phase.FAILED: ("Failed verification", "未通过核验"),
    Phase.COMPLETED: ("Draft ready", "草稿已就绪"),
    Phase.CANCELLED: ("Cancelled", "已取消"),
}
_EVIDENCE = {
    "instruction": ("Source", "来源"),
    "decision": ("Decision", "决定"),
    "previous": ("Prior draft", "前版草稿"),
    "dependency": ("Dependency", "依赖草稿"),
}


_LABELS: dict[PointKind, tuple[str, str]] = {
    "goal": ("Goal", "目标"),
    "constraint": ("Constraint", "约束"),
    "fact": ("Reported", "线索"),
    "decision": ("Decision", "决定"),
    "hypothesis": ("Hypothesis", "假设"),
    "conflict": ("Disputed", "分歧"),
    "option": ("Option", "方案"),
    "question": ("Open question", "待核实"),
    "withdrawn": ("Withdrawn", "已撤回"),
}


def discussion_text(summary: Discussion | None, *, chinese: bool) -> str | None:
    if not summary:
        return None
    redact = LocalRedactor()
    lines = []
    if summary.draft_pending:
        lines.append(
            "草稿尚未更新，以最新讨论为准。"
            if chinese
            else "Draft not yet updated. Prefer the latest discussion."
        )
    for point in summary.points:
        label = _LABELS[point.kind][int(chinese)]
        lines.append(f"- {label} · {_clean(point.text, redact)[:72]}")
    return "\n".join(lines)


def handoff_text(
    record: Record, project: str, *, chinese: bool, summary: Discussion | None = None
) -> str:
    """Extract only selected fields. Never paraphrase a decision or supply an inferred result."""
    redactor = LocalRedactor()

    def tr(en: str, zh: str) -> str:
        return zh if chinese else en

    def short(value: str, limit: int, *, draft: bool = False) -> str:
        cleaned = _clean(value, redactor)
        if draft:
            parts = []
            for line in cleaned.splitlines():
                line = _PREFIX.sub("", line).replace("**", "").strip()
                if line and not _SECTION.fullmatch(line) and not line.startswith(("```", "~~~")):
                    parts.append(" ".join(line.split()))
            if parts:
                cleaned = " · ".join(parts)
        text = " ".join(cleaned.split())
        if len(text) <= limit:
            return text
        # Don't present a partial sentence as a complete claim.
        boundary = max(
            text.rfind(mark, 0, limit - 1) for mark in ("。", "！", "？", ". ", "; ", "；", " · ")
        )
        return text[: boundary + 1 if boundary >= limit // 3 else limit - 1].rstrip() + "…"

    source = {
        Origin.HUMAN: tr("Manual task", "手动任务"),
        Origin.FEISHU: tr("Feishu", "飞书"),
        Origin.SYNTHETIC: tr("Simulated event", "模拟事件"),
    }[record.origin]
    lines = [
        f"ALDER · {short(project, 72)} · {source} · {tr(*_STATUS[record.phase])}",
        tr(
            "Reference only. Drafts and quotes are untrusted. No action is authorized. … marks omissions.",
            "仅供参考。草稿和引文均为未核实资料，不授予执行权限。… 表示省略。",
        ),
    ]

    def add(label: str, value: str | None, limit: int, *, draft: bool = False) -> None:
        if value and value.strip():
            lines.append(f"- {label} · {short(value, limit, draft=draft)}")

    notes = discussion_text(summary, chinese=chinese)
    if notes:
        lines.append(tr("Latest discussion", "最新讨论"))
        lines.append(notes)
    elif record.origin == Origin.HUMAN:
        add(tr("Goal", "目标"), record.goal, 180)
        if record.instruction != record.goal:
            add(tr("Request", "需求"), record.instruction, 160)
        add(tr("Acceptance", "验收"), record.acceptance, 180)
    elif record.origin == Origin.FEISHU:
        template = template_for(record.goal)
        add(tr("Goal", "目标"), tr(template.instructions, template.zh), 140)
    elif record.phase != Phase.COMPLETED:
        add(
            tr("Goal", "目标"),
            tr("Assess changes, impact and next decision.", "分析事件变化、影响与待决定事项。"),
            100,
        )
    constraint = (
        tr("Deadline", "截止时间") if record.origin == Origin.FEISHU else tr("Constraints", "约束")
    )
    add(constraint, record.constraints, 240)
    add(tr("Decision", "补充决定"), record.decision, 200)
    add(tr("Open question", "待确认"), record.question, 180)
    if record.phase == Phase.COMPLETED and record.delivery:
        # Keep all verified points, then fit the draft and optional older quotations.
        remaining = 2400 - len("\n".join(lines)) - 12
        add(tr("Draft", "草稿"), record.delivery.draft, min(460, remaining), draft=True)
        for evidence in record.delivery.evidence[:2]:
            if notes and (evidence.quote in notes or summary and summary.draft_pending):
                continue
            if len("\n".join(lines)) + 160 > 2400:
                break
            label = tr(*_EVIDENCE[evidence.source])
            if evidence.index:
                label += f" {evidence.index}"
            add(label + tr(" excerpt", "引文"), evidence.quote, 120)
        if len(record.delivery.evidence) > 2 and len("\n".join(lines)) < 2360:
            lines.append(tr("Additional evidence in ALDER.", "其余依据见 ALDER。"))
    else:
        lines.append(tr("No verified result yet.", "暂无已核验结果。"))
    return "\n".join(lines)
