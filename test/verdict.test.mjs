import test from "node:test";
import assert from "node:assert/strict";
import { aggregateAttempts, buildMatchesFix, observedStagingBuild } from "../src/verdict.mjs";

test("requires repeated product failures", () => {
  assert.equal(aggregateAttempts([{ verdict: "product_fail" }], 2), "inconclusive");
  assert.equal(aggregateAttempts([
    { verdict: "product_fail" },
    { verdict: "product_fail" }
  ], 2), "product_fail");
});

test("mixed pass and failure is inconclusive", () => {
  assert.equal(aggregateAttempts([
    { verdict: "product_fail" },
    { verdict: "pass" }
  ], 2), "inconclusive");
});

test("build identity must be stable and match the requested SHA", () => {
  assert.equal(observedStagingBuild([
    { stagingBuild: "abcdef123" },
    { stagingBuild: "abcdef123" }
  ]), "abcdef123");
  assert.equal(observedStagingBuild([
    { stagingBuild: "abcdef123" },
    { stagingBuild: "999999999" }
  ]), null);
  assert.equal(buildMatchesFix("abcdef123456", "abcdef1"), true);
  assert.equal(buildMatchesFix(null, "abcdef1"), false);
});
