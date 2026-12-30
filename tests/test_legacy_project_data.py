"""Retiring project documents must preserve old databases without creating new archives."""

import sqlite3
from contextlib import closing
from pathlib import Path

import pytest
from test_desk import register

from apps.sidecar.services.tasks import TaskService


def snapshot(db: sqlite3.Connection) -> tuple[str, ...]:
    return tuple(
        line
        for line in db.iterdump()
        if line.startswith(('INSERT INTO "project_artifacts"', 'INSERT INTO "artifact_'))
    )


@pytest.mark.parametrize("version", [4, 5, 7])
def test_legacy_documents_survive_reopen_and_project_removal(tmp_path: Path, version: int) -> None:
    path = tmp_path / "tasks.sqlite3"
    with TaskService(path) as tasks:
        project = register(tasks)
    with closing(sqlite3.connect(path)) as db:
        assert not db.execute(
            "SELECT name FROM sqlite_master WHERE name IN "
            "('project_artifacts','artifact_versions','artifact_receipts')"
        ).fetchall()
        db.executescript("""
            CREATE TABLE project_artifacts(id PRIMARY KEY, project, latest, revision, updated);
            CREATE TABLE artifact_versions(artifact, number, base, title, category, content,
                author, created, confirmed, source, source_revision, fingerprint,
                PRIMARY KEY(artifact, number));
            CREATE TABLE artifact_receipts(request PRIMARY KEY, project, digest, artifact, revision);
            CREATE TRIGGER erase_project_artifacts AFTER DELETE ON local_projects BEGIN
                DELETE FROM project_artifacts WHERE project=OLD.id;
                DELETE FROM artifact_receipts WHERE project=OLD.id;
            END;
            CREATE TRIGGER erase_versions AFTER DELETE ON project_artifacts BEGIN
                DELETE FROM artifact_versions WHERE artifact=OLD.id;
            END;
            INSERT INTO artifact_versions VALUES
                ('doc',1,NULL,'初稿','plan','原文','user',10,1,NULL,NULL,NULL),
                ('doc',2,1,'修改','plan','更新','user',20,0,'chat',1,'fingerprint');
        """)
        db.execute("INSERT INTO project_artifacts VALUES ('doc',?,2,2,20)", (project.project_id,))
        db.execute(
            "INSERT INTO artifact_receipts VALUES ('request',?,'digest','doc',2)",
            (project.project_id,),
        )
        if version >= 5:
            db.execute("ALTER TABLE artifact_receipts ADD COLUMN saved_version INTEGER")
            db.execute("UPDATE artifact_receipts SET saved_version=2")
        db.execute(f"PRAGMA user_version={version}")
        db.commit()
        before = snapshot(db)
        assert len(before) == 4

    with TaskService(path) as reopened:
        assert reopened.delete_project(project) == project

    with closing(sqlite3.connect(path)) as db:
        assert snapshot(db) == before
        assert db.execute("PRAGMA integrity_check").fetchone() == ("ok",)
