import test from "node:test";
import assert from "node:assert/strict";
import { executeCase } from "../src/runner.mjs";

const context = {
  stagingOrigin: "https://staging.example.test",
  repository: "ChronoAIProject/cma",
  issueNumber: 1,
  fixSha: null
};

test("executes an allowlisted command without a shell and reads its result file", async () => {
  const script = [
    "const fs=require('node:fs');",
    "fs.writeFileSync(process.env.CMA_REGRESSION_RESULT_PATH,",
    "JSON.stringify({verdict:'pass',assertion:'fixture',evidence:['ok']}));"
  ].join("");
  const result = await executeCase({
    caseDefinition: {
      id: "fixture",
      runner: { command: [process.execPath, "-e", script], timeoutMs: 5000 }
    },
    context,
    repositoryRoot: process.cwd(),
    defaultTimeoutMs: 5000
  });
  assert.equal(result.verdict, "pass");
  assert.equal(result.assertion, "fixture");
  assert.deepEqual(result.evidence, ["ok"]);
});

test("classifies a missing result as infrastructure failure", async () => {
  const result = await executeCase({
    caseDefinition: {
      id: "fixture",
      runner: { command: [process.execPath, "-e", "process.exit(0)"], timeoutMs: 5000 }
    },
    context,
    repositoryRoot: process.cwd(),
    defaultTimeoutMs: 5000
  });
  assert.equal(result.verdict, "infra_error");
  assert.equal(result.assertion, "runner_result_missing");
});

test("a non-zero process cannot report a product verdict", async () => {
  const script = [
    "const fs=require('node:fs');",
    "fs.writeFileSync(process.env.CMA_REGRESSION_RESULT_PATH,",
    "JSON.stringify({verdict:'product_fail',assertion:'fixture'}));",
    "process.exit(1);"
  ].join("");
  const result = await executeCase({
    caseDefinition: {
      id: "fixture",
      runner: { command: [process.execPath, "-e", script], timeoutMs: 5000 }
    },
    context,
    repositoryRoot: process.cwd(),
    defaultTimeoutMs: 5000
  });
  assert.equal(result.verdict, "infra_error");
  assert.equal(result.assertion, "runner_nonzero_exit");
});
