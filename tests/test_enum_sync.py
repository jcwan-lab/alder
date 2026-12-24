"""Verify canonical domain enums stay 100% synced between Python and TypeScript."""

import ast
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PY_ENUMS = ROOT / "src" / "alder" / "contracts" / "enums.py"
TS_ENUMS = ROOT / "apps" / "web" / "src" / "core" / "enums" / "index.ts"

TS_ENUM_BLOCK = re.compile(
    r"export const (\w+)\s*=\s*\{(.*?)\}\s*as const;",
    re.DOTALL,
)
TS_ENUM_PAIR = re.compile(r"(\w+)\s*:\s*\"([^\"]+)\"")


def _parse_python_enums(path: Path) -> dict[str, dict[str, str]]:
    tree = ast.parse(path.read_text(encoding="utf-8"), filename=str(path))
    result: dict[str, dict[str, str]] = {}
    for node in tree.body:
        if not isinstance(node, ast.ClassDef):
            continue
        members: dict[str, str] = {}
        for stmt in node.body:
            if (
                isinstance(stmt, ast.Assign)
                and len(stmt.targets) == 1
                and isinstance(stmt.targets[0], ast.Name)
                and isinstance(stmt.value, ast.Constant)
                and isinstance(stmt.value.value, str)
            ):
                members[stmt.targets[0].id] = stmt.value.value
        if members:
            result[node.name] = members
    return result


def _parse_ts_enums(path: Path) -> dict[str, dict[str, str]]:
    content = path.read_text(encoding="utf-8")
    result: dict[str, dict[str, str]] = {}
    for match in TS_ENUM_BLOCK.finditer(content):
        name, body = match.group(1), match.group(2)
        result[name] = {k: v for k, v in TS_ENUM_PAIR.findall(body)}
    return result


def test_python_and_typescript_enums_match() -> None:
    py_enums = _parse_python_enums(PY_ENUMS)
    ts_enums = _parse_ts_enums(TS_ENUMS)
    assert py_enums, "No Python enums parsed from src/alder/contracts/enums.py"
    assert py_enums == ts_enums, f"Enum mismatch:\nPY={py_enums}\nTS={ts_enums}"
