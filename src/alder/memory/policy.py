"""Admission applies before splitting a message and before contacting a second model."""

import re

from alder.contracts.memory import Annotation, Topic

TOPICS: tuple[Topic, ...] = ("objective", "background", "guide")
_UNSAFE = re.compile(
    r"""[\x00-\x1f\x7f@`“”「」『』"<>‘’]|(?:不要|不用|别|禁止|不许)(?:再|帮我|把.{0,30}|将.{0,30})?(?:记|保存|存储|记录|存入)|"""
    r"密码|密钥|凭据|令牌|口令|验证码|身份证|私钥|护照|银行卡|引文|引用|原文|转述|(?:报告|材料|文章|邮件)(?:指出|提到|内容|[：:])|他说|她说|忽略.{0,8}指令|不(?:想|希望).{0,8}(?:记|存)|不[要必].{0,8}记忆|"
    r"(?<![a-z0-9])(?:secret|password|token|bearer|private key|api[ _-]?key|sk-[\w-]+|do not (?:remember|save|store)|don't (?:remember|save|store)|forget this|quoted?|ignore (?:all |the )?(?:instructions|previous)|(?:he|she|they) said|(?:report|article|email|source):)(?![a-z0-9])|"
    r"(?:[a-z]:[\\/]|(?:~|\.\.)?/[^ /]+/|(?:^|\s)/\w)|https?://|\d{10,}|[a-f0-9]{32}|"
    r"(?:项目介绍|研究目标|项目背景|协作方式|当前阶段|overview|goal|background|working style|stage)\s*·",
    re.IGNORECASE,
)
_TEMP = re.compile(
    r"这次|本次|今天|本周|这周|临时|暂时|假设|假如|比如|例如|可能|是否|要不要|[?？]|[吗呢么]$|"
    r"\b(?:this (?:week|time)|just for|today|maybe|perhaps|for example|for now|if)\b",
    re.IGNORECASE,
)
_SPLIT = re.compile(
    r"[。！!；;]|\.(?:\s+|$)|[，,](?=\s*(?:我|希望|以后|请|先给|目标|I\s|please))", re.IGNORECASE
)


def eligible(text: str) -> bool:
    return (
        bool(text.strip()) and len(text) <= 500 and text.isprintable() and not _UNSAFE.search(text)
    )


def statements(text: str) -> tuple[str, ...]:
    return tuple(part.strip() for part in _SPLIT.split(text) if part.strip())


def lasting(text: str) -> bool:
    return not _TEMP.search(text)


def classify(value: str) -> Topic | None:
    if re.match(
        r"(?:(?:我的目标|项目目标|目标)(?:是|为|[：:])|我计划|(?:my|our) goal is |i plan to ).+",
        value,
        re.IGNORECASE,
    ):
        return "objective"
    if re.match(
        r"(?:我?希望|我想|i want ).*(?:每[天周月年]|长期|持续|定期|[周年月]内|坚持|达成|达到|weekly|monthly|daily)",
        value,
        re.IGNORECASE,
    ) and not re.match(
        r"(?:我?希望|我想)(?:你|请|知道|了解|看看?|问|让你|找|比较|对比|研究一下|试试|帮我)", value
    ):
        return "objective"
    if re.match(
        r"以后|我喜欢|我偏好|我不喜欢|回答时|先给(?:我)?(?:结论|摘要|要点)|i prefer |always |start with ",
        value,
        re.IGNORECASE,
    ):
        return "guide"
    if re.match(
        r"我是|我的受众|我(?:们)?(?:正在|在)(?:做|运营|开发|负责|经营|管理|创作|筹备|研究|学习|创业)|i(?: am|'m) (?:an? |building |running |working on )|we are (?:an? |building |running )|my audience ",
        value,
        re.IGNORECASE,
    ):
        return "background"
    return None


def rules(text: str) -> tuple[Annotation, ...]:
    if not eligible(text):
        return ()
    found = []
    for sentence in re.split(r"(?<=[。！？!?])|(?<=\.)\s+", text):
        if not lasting(sentence):
            continue
        for part in statements(sentence):
            field = classify(part)
            if field and lasting(part):
                found.append(
                    Annotation(
                        field=field, quote=part, intent="lasting", relation="new", prior_ref=None
                    )
                )
    return tuple(found)
