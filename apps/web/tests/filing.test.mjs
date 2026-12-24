import { test } from "node:test";
import assert from "node:assert/strict";
import { batch, fileRecord, stageLabel } from "../src/core/ipc/filingTypes.ts";
const s = {
  run_id: "run",
  stage: "review",
  version: 7,
  demo: true,
  plan: {
    plan_id: "p",
    run_id: "run",
    plan_version: 3,
    ops: [
      { op_id: "a", target_relpath: "PDF/a.pdf" },
      { op_id: "b", target_relpath: "PDF/b.pdf" },
      { op_id: "dup", target_relpath: null },
    ],
  },
};
test("an edit is explicitly approved and all omitted writable rows are rejected", () => {
  assert.deepEqual(batch(s, { b: "Archive/b.pdf" }), {
    run_id: "run",
    plan_id: "p",
    plan_version: 3,
    decisions: [
      { op_id: "a", approval_status: "rejected" },
      { op_id: "b", approval_status: "edited_and_approved", edited_target_relpath: "Archive/b.pdf" },
    ],
  });
  assert.equal(batch(s, { a: "PDF/a.pdf" }).decisions[0].approval_status, "approved");
  assert.equal(batch(s, {}, true).decisions.filter((d) => d.approval_status === "rejected").length, 2);
});
test("cannot submit an empty selection, stale plan or a duplicate row", () => {
  for (const selection of [{}, { dup: "other.pdf" }, { a: " " }]) {
    assert.throws(() => batch(s, selection));
  }
  assert.throws(() => batch({ ...s, stage: "revoked" }, { a: "x" }));
  assert.throws(() => batch({ ...s, run_id: "wrong" }, { a: "x" }));
});
test("task badges distinguish real moves and uncertain results", () => {
  assert.equal(fileRecord(s, "c").status, "waiting_approval");
  assert.equal(fileRecord({ ...s, stage: "uncertain" }, "c").status, "failed");
  assert.deepEqual(stageLabel({ ...s, stage: "applied" }), ["Applied", "已应用"]);
});
