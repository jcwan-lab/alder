import assert from "node:assert/strict";
import test from "node:test";
import { localCommand } from "../src/core/preview/projectActions.ts";
import { previewTurn } from "../src/core/preview/workspace.ts";

test("retired research aliases cannot launch tools or replace project commands", () => {
  for (const text of ["/", "/Res", "/research", "/deep research", "/研究", "/深度研究"]) {
    assert.equal(localCommand(text), undefined);
    const turn = previewTurn([text, text]);
    assert.equal(turn.research, undefined);
    assert.equal(turn.runId, undefined);
  }
  assert.equal(localCommand("/进展"), "progress");
  assert.equal(localCommand("/artifacts"), undefined);
});
