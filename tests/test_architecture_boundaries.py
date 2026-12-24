"""AST-based static import boundary checks enforcing ALDER read/write isolation."""

import ast
import subprocess
import sys
from importlib.util import resolve_name
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CORE = ROOT / "src" / "alder"


def _collect_imports(directory: Path) -> list[tuple[Path, str]]:
    imports: list[tuple[Path, str]] = []
    files = sorted(directory.rglob("*.py"))
    assert files, f"No Python modules found in {directory}"
    source_root = ROOT / "src" if directory.is_relative_to(CORE) else ROOT
    for py_file in files:
        package = ".".join(py_file.parent.relative_to(source_root).parts)
        tree = ast.parse(py_file.read_text(encoding="utf-8"), filename=str(py_file))
        for node in ast.walk(tree):
            if isinstance(node, ast.Import):
                for alias in node.names:
                    imports.append((py_file.relative_to(ROOT), alias.name))
            elif isinstance(node, ast.ImportFrom):
                module = resolve_name("." * node.level + (node.module or ""), package)
                imports.append((py_file.relative_to(ROOT), module))
                for alias in node.names:
                    imports.append((py_file.relative_to(ROOT), f"{module}.{alias.name}"))
    return imports


def test_installed_core_loads_without_repo_or_pythonpath(tmp_path: Path) -> None:
    # Isolated mode ignores PYTHONPATH and the current directory, but loads the installed package.
    imports = (
        "from alder.sandbox.grants import ReadGrant\n"
        "from alder.agent_loop.engine import run_loop\n"
        "from alder.models.sample import SamplePlanner\n"
        "from alder.executor.engine import SandboxExecutor\n"
        "from alder.storage.undo_store import SQLiteUndoStore"
    )
    subprocess.run([sys.executable, "-I", "-c", imports], check=True, cwd=tmp_path)


def test_core_is_independent_of_entry_points() -> None:
    for path, mod in _collect_imports(CORE):
        assert mod.split(".")[0] not in {"apps", "evals", "src", "packages"}, (
            f"{path} imports {mod}"
        )


def test_contracts_has_no_upstream_business_imports() -> None:
    forbidden_prefixes = (
        "alder.runtime",
        "alder.agent_loop",
        "alder.models",
        "alder.context",
        "alder.storage",
        "alder.tools",
        "alder.executor",
        "alder.sandbox",
        "alder.memory",
    )
    violations = [
        f"{path} imports {mod}"
        for path, mod in _collect_imports(CORE / "contracts")
        if mod.startswith(forbidden_prefixes)
    ]
    assert not violations, "\n".join(violations)


def test_execution_layers_remain_independent() -> None:
    common = ("alder.executor", "alder.storage", "alder.sandbox")
    for layer, extra in {
        "runtime": ("alder.agent_loop", "alder.tools", "alder.models", "alder.context"),
        "tools": ("alder.runtime", "alder.agent_loop", "alder.models", "alder.context"),
        "agent_loop": ("alder.models",),
        "models": ("alder.runtime",),
        "context": ("alder.runtime", "alder.models"),
        "memory": ("alder.runtime", "alder.agent_loop", "alder.tools", "alder.models", "alder.context"),
    }.items():
        for path, mod in _collect_imports(CORE / layer):
            assert not mod.startswith(common + extra), f"{path} imports {mod}"


def test_sandbox_only_depends_on_contracts_and_standard_library() -> None:
    for path, mod in _collect_imports(CORE / "sandbox"):
        assert mod.split(".")[0] in sys.stdlib_module_names or mod.startswith(
            ("alder.contracts.", "alder.sandbox.")
        ), f"{path} imports {mod}"
    for path, mod in _collect_imports(ROOT / "apps/sidecar/services"):
        if path.name == "sandboxes.py":
            assert not mod.startswith(("alder.executor", "alder.tools")), mod


def test_executor_never_imports_runtime_or_llm_http_clients() -> None:
    forbidden_prefixes = (
        "alder.models",
        "alder.context",
        "alder.runtime",
        "alder.agent_loop",
        "alder.tools",
        "httpx",
        "openai",
        "anthropic",
        "langchain",
        "langgraph",
        "apps",
    )
    violations = [
        f"{path} imports {mod}"
        for path, mod in _collect_imports(CORE / "executor")
        if mod.startswith(forbidden_prefixes)
    ]
    assert not violations, "\n".join(violations)


def test_sidecar_transport_has_no_write_or_model_imports() -> None:
    forbidden = (
        "alder.models",
        "alder.context",
        "alder.agent_loop",
        "alder.tools",
        "alder.storage",
        "alder.executor",
        "alder.sandbox",
        "alder.runtime",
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
    for path, mod in _collect_imports(CORE / "storage"):
        assert not mod.startswith(
            ("apps", "alder.runtime", "alder.agent_loop", "alder.tools", "alder.models")
        ), f"{path} imports {mod}"
