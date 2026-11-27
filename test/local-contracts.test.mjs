import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { loadLocalContractRegistry, validateLocalContract } from "../src/local-contracts.mjs";

const contract = {
  schema: "cma-local-regression-contract/v1",
  repository: { id: 1330597394, fullName: "ChronoAIProject/cma" },
  issueNumber: 4179,
  suite: "responses-v2-authentication",
  mode: "observe",
  fixSha: null,
  sourceUrl: "https://github.com/ChronoAIProject/cma/issues/4179"
};

test("loads an Issue-specific observe-only local contract", async () => {
  const directory = await mkdtemp(resolve(tmpdir(), "cma-local-contracts-"));
  try {
    await writeFile(resolve(directory, "issue-4179.json"), JSON.stringify(contract));
    const registry = await loadLocalContractRegistry(directory);
    const selected = registry.get(1330597394, 4179);
    assert.equal(selected.suite, "responses-v2-authentication");
    assert.equal(selected.mode, "observe");
    assert.equal(selected.file, "issue-4179.json");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("rejects auto mode for local contracts", () => {
  assert.throws(
    () => validateLocalContract({ ...contract, mode: "auto" }),
    /mode must be observe/
  );
});

test("rejects malformed suite and fix identifiers", () => {
  assert.throws(
    () => validateLocalContract({ ...contract, suite: "../script" }),
    /suite is invalid/
  );
  assert.throws(
    () => validateLocalContract({ ...contract, fixSha: "not-a-sha" }),
    /fixSha must be null/
  );
});
