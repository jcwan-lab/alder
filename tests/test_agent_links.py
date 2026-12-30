import re
from pathlib import Path
from urllib.parse import unquote, urlsplit

ROOT = Path(__file__).resolve().parents[1]
INLINE_LINK = re.compile(r"\]\((?:<([^>]+)>|([^\s)]+))\)")


def test_root_guide_routes_to_each_harness_directory() -> None:
    guide = (ROOT / "AGENTS.md").read_text(encoding="utf-8")
    entries = {
        Path(urlsplit(match.group(1) or match.group(2)).path).parent
        for match in INLINE_LINK.finditer(guide)
    }
    directories = {
        path.relative_to(ROOT)
        for path in (ROOT / "harness").iterdir()
        if path.is_dir() and not path.name.startswith(".") and path.name != "__pycache__"
    }
    missing = directories - entries
    assert not missing, f"Missing routes in AGENTS.md: {sorted(missing)}"


def test_agent_guides_and_readmes_link_to_existing_files() -> None:
    guides = [
        ROOT / "AGENTS.md",
        ROOT / "README.md",
        ROOT / "README_zh.md",
        *(ROOT / "harness").rglob("*.md"),
    ]
    broken: list[str] = []
    for guide in guides:
        for match in INLINE_LINK.finditer(guide.read_text(encoding="utf-8")):
            target = urlsplit(match.group(1) or match.group(2))
            if target.scheme or target.netloc or not target.path:
                continue
            if not (guide.parent / unquote(target.path)).exists():
                broken.append(f"{guide.relative_to(ROOT)} -> {target.path}")

    assert not broken, "\n".join(broken)


def test_release_plans_use_documented_routes_and_cover_milestones() -> None:
    harness = ROOT / "harness"
    navigation = (harness / "architecture/desktop-navigation.md").read_text(encoding="utf-8")
    # Address examples such as /runs/R7 in a walkthrough aren't route templates.
    route_pattern = re.compile(r"`(/[a-z][a-zA-Z0-9_/:?=\-]*)`")
    documented = {
        path
        for row in navigation.splitlines()
        if row.startswith("| ")
        for path in route_pattern.findall(row)
    }
    used: set[str] = set()
    for release in sorted((harness / "plan").glob("release_*")):
        roadmap = (release / "roadmap.md").read_text(encoding="utf-8")
        stages = re.findall(r"^## (M\d+) ·", roadmap, re.MULTILINE)
        assert stages and stages == [f"M{i}" for i in range(1, len(stages) + 1)], release
        sections = re.split(r"^## ", roadmap, flags=re.MULTILINE)
        for section in sections:
            if re.match(r"M\d+ ·", section):
                assert re.search(r"^\*\*(回归|通过条件)\*\*\s+\S", section, re.MULTILINE), (
                    release,
                    section.splitlines()[0],
                )
        routes = set(route_pattern.findall(roadmap))
        assert routes <= documented, (release, routes - documented)
        used.update(routes)
    # /settings redirects to its first section rather than being a separate feature.
    assert documented - used <= {"/settings"}, documented - used
