// Exercise the same numeric payloads and evidence binding as the desktop with synthetic data.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { randomUUID } from "node:crypto";
import { sample, goals } from "../apps/web/src/core/preview/research.ts";
import { comparison, exampleFacts } from "../apps/web/src/core/preview/comparisons.ts";
import { sameStudy, studySteps } from "../apps/web/src/core/preview/taskView.ts";
import { numericInput, validateResult } from "../apps/web/src/core/ipc/taskTypes.ts";

const env = { ...process.env };
delete env.ALDER_APP_DATA;
const exe = process.argv[2];
const child = spawn(exe ?? ".venv/bin/python", exe ? [] : ["-m", "apps.sidecar"], {
  env,
  stdio: ["pipe", "pipe", "inherit"],
});
const closed = once(child, "close");
const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
let id = 0;
const key = () => randomUUID().replaceAll("-", "");
async function call(command, payload) {
  const frame = JSON.stringify({ protocol: 1, id: ++id, command, payload }) + "\n";
  assert.ok(Buffer.byteLength(frame) <= 32768);
  child.stdin.write(frame);
  const reply = await lines.next();
  assert.ok(!reply.done);
  assert.ok(Buffer.byteLength(reply.value) + 1 <= 32768);
  const response = JSON.parse(reply.value);
  assert.equal(response.id, id);
  assert.equal(response.error, undefined);
  return response.result;
}
const deadline = setTimeout(() => child.kill(), 120000);
try {
  for (const goal of Object.keys(goals)) {
    const fixture = comparison(goal) ? exampleFacts(goal) : sample;
    for (const source of ["sample", "paste"]) {
      const input = { ...fixture, source };
      const ids = { request_id: key(), conversation_id: key(), message_id: key() };
      const request = { kind: "research", goal, source, ...ids, ...numericInput(input) };
      let task = await call("start_run", request);
      const ref = { run_id: ids.request_id, conversation_id: ids.conversation_id };
      assert.equal(task.run_id, ref.run_id);
      while (["pending", "running"].includes(task.status)) {
        await delay(35);
        const replay = await call("subscribe_run", { ...ref, after_seq: task.last_seq });
        for (const [i, e] of replay.events.entries()) assert.equal(e.seq, task.last_seq + i + 1);
        task = replay.snapshot;
      }
      assert.equal(task.status, "completed");
      const data = await call("get_artifact_page", { ...ref, version: task.version, offset: 0 });
      assert.equal(data.next_offset, null);
      validateResult(input, data);
      console.log(goal, source, task.size, "verified");
    }
  }
  // Verify the phases, version and task identity that drive the M5 conversation card.
  for (const goal of ["models", "peers"]) {
    const request = {
      kind: "research",
      goal,
      source: "sample",
      request_id: key(),
      conversation_id: key(),
      message_id: key(),
      pause_before_analysis: true,
    };
    let task = await call("start_run", request);
    const ref = { run_id: request.request_id, conversation_id: request.conversation_id };
    for (const expected of ["paused", "completed"]) {
      while (["running", "pending"].includes(task.status)) {
        await delay(45);
        const next = (await call("subscribe_run", { ...ref, after_seq: task.last_seq })).snapshot;
        assert.ok(sameStudy(task, next));
        task = next;
      }
      assert.equal(task.status, expected);
      assert.ok(sameStudy(task, await call("get_run", ref)));
      const { labels, index } = studySteps({ goal, backend: task });
      assert.equal(index, expected === "paused" ? 1 : labels.length - 1);
      if (expected === "paused") {
        const resumed = await call("resume_run", { ...ref, version: task.version });
        assert.ok(sameStudy(task, resumed));
        task = resumed;
      }
    }
    console.log(goal, "pause, resume and progress verified");
  }
  const listing = await call("list_runs", {});
  assert.deepEqual(listing.runs, []);
} finally {
  child.stdin.end();
  const [code] = await closed;
  clearTimeout(deadline);
  assert.equal(code, 0);
}
