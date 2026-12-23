"""AST-based static import boundary checks enforcing ALDER read/write isolation."""

import ast
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def _collect_imports(directory: Path) -> list[tuple[Path, str]]:
    imports: list[tuple[Path, str]] = []
    if not directory.exists():
        return imports
    for py_file in sorted(directory.rglob("*.py")):
        tree = ast.parse(py_file.read_text(encoding="utf-8"), filename=str(py_file))
        for node in ast.walk(tree):
            if isinstance(node, ast.Import):
                for alias in node.names:
                    imports.append((py_file.relative_to(ROOT), alias.name))
            elif isinstance(node, ast.ImportFrom) and node.module:
                imports.append((py_file.relative_to(ROOT), node.module))
                for alias in node.names:
                    imports.append((py_file.relative_to(ROOT), f"{node.module}.{alias.name}"))
    return imports


def test_contracts_has_no_upstream_business_imports() -> None:
    forbidden_prefixes = ("apps", "packages.runtime", "packages.executor", "packages.evals")
    violations = [
        f"{path} imports {mod}"
        for path, mod in _collect_imports(ROOT / "packages" / "contracts")
        if mod.startswith(forbidden_prefixes)
    ]
    assert not violations, "\n".join(violations)


def test_runtime_never_imports_executor_engine() -> None:
    forbidden_prefixes = ("packages.executor",)
    violations = [
        f"{path} imports {mod}"
        for path, mod in _collect_imports(ROOT / "packages" / "runtime")
        if mod.startswith(forbidden_prefixes)
    ]
    assert not violations, "\n".join(violations)


def test_executor_never_imports_runtime_or_llm_http_clients() -> None:
    forbidden_prefixes = (
        "packages.runtime",
        "httpx",
        "openai",
        "anthropic",
        "langchain",
        "langgraph",
        "apps",
    )
    violations = [
        f"{path} imports {mod}"
        for path, mod in _collect_imports(ROOT / "packages" / "executor")
        if mod.startswith(forbidden_prefixes)
    ]
    assert not violations, "\n".join(violations)


def test_sidecar_transport_has_no_write_or_model_imports() -> None:
    forbidden = (
        "packages.storage",
        "packages.executor",
        "packages.runtime",
        "langchain",
        "langgraph",
    )
    violations = [
        f"{path} imports {mod}"
        for path, mod in _collect_imports(ROOT / "apps" / "sidecar")
        if path.parent == Path("apps/sidecar") and mod.startswith(forbidden)
    ]
    assert not violations, "\n".join(violations)


def test_storage_never_imports_app_or_runtime() -> None:
    for path, mod in _collect_imports(ROOT / "packages" / "storage"):
        assert not mod.startswith(("apps", "packages.runtime")), f"{path} imports {mod}"
