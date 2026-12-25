import test from "node:test";
import assert from "node:assert/strict";
import { duration, age } from "../src/core/chatTime.ts";

test("reply duration supports subsecond previews and long replies", () => {
  assert.equal(duration(0, true), "不到 1 秒");
  assert.equal(duration(999, false), "<1s");
  assert.equal(duration(17003, true), "17 秒");
  assert.equal(duration(59999, false), "59s");
  assert.equal(duration(60100, false), "1m 0s");
  assert.equal(duration(125333, true), "2 分 5 秒");
});

test("sidebar reports relative time without negative minutes after clock changes", () => {
  assert.equal(age(-300, true), "刚刚");
  assert.equal(age(60000, false), "1m");
  assert.equal(age(3600000, true), "1 小时前");
  assert.equal(age(86400000, false), "1d");
});
