import assert from "node:assert/strict";
import test from "node:test";
import { matchesResearch } from "../src/features/workbench/skillShortcut.ts";

test("skill filter accepts only leading prefixes of research aliases", () => {
  for (const text of ["/", "/Res", "/deep research", "/研究", "/深度研究"]) {
    assert.equal(matchesResearch(text), true, text);
  }
  for (const text of ["", "research", "x /", "/Users/me", "/research/", "/研究\n", "//", "/other"]) {
    assert.equal(matchesResearch(text), false, text);
  }
});
