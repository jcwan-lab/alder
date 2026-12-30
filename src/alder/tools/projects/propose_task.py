"""A terminal suggestion only. This is never registered as an executable tool."""

from alder.contracts.tool_calling import Definition

NAME = "propose_task"
DEFINITION = Definition(
    name=NAME,
    description="Explicit work requests only. For plan send ONLY action and plan with 1-6 "
    "distinct goals in plan.items. Omit unused fields. Use earlier 1-based depends_on indices "
    "for real dependencies. Ask a question only for missing inputs. No tools or files in drafts. "
    "For continue or cancel use run_id or exact goal from the current message. "
    "Require user confirmation. Never claim execution.",
    parameters={
        "type": "object",
        "properties": {
            "action": {"type": "string", "enum": ["cancel", "plan", "continue"]},
            "run_id": {"type": "string"},
            "target": {"type": "string"},
            "plan": {
                "type": "object",
                "properties": {
                    "items": {
                        "type": "array",
                        "items": {
                            "type": "object",
                            "properties": {
                                "goal": {"type": "string"},
                                "acceptance": {"type": "string"},
                                "question": {"type": "string"},
                                "constraints": {"type": "string"},
                                "depends_on": {"type": "array", "items": {"type": "integer"}},
                            },
                            "required": ["goal", "acceptance"],
                            "additionalProperties": False,
                        },
                    }
                },
                "required": ["items"],
                "additionalProperties": False,
            },
        },
        "required": ["action"],
        "additionalProperties": False,
    },
)
