import { readdir, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { assert } from "./errors.mjs";

const SCHEMA = "cma-local-regression-contract/v1";
const SUITE_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const SHA = /^[0-9a-f]{7,40}$/i;

export async function loadLocalContractRegistry(directory) {
  const entries = (await readdir(directory, { withFileTypes: true }))
    .filter((entry) => entry.isFile() && entry.name.endsWith(".json"))
    .sort((left, right) => left.name.localeCompare(right.name));
  const contracts = new Map();

  for (const entry of entries) {
    const contract = validateLocalContract(JSON.parse(
      await readFile(resolve(directory, entry.name), "utf8")
    ));
    const key = contractKey(contract.repository.id, contract.issueNumber);
    assert(!contracts.has(key),
      `duplicate local contract for repository ${contract.repository.id} issue ${contract.issueNumber}`);
    contracts.set(key, { ...contract, file: entry.name });
  }

  return {
    get(repositoryId, issueNumber) {
      return contracts.get(contractKey(repositoryId, issueNumber)) ?? null;
    },
    list() {
      return [...contracts.values()];
    }
  };
}

export function validateLocalContract(input) {
  assert(input && typeof input === "object" && !Array.isArray(input),
    "local contract must be an object");
  assert(input.schema === SCHEMA, `local contract schema must be ${SCHEMA}`);
  assert(input.repository && typeof input.repository === "object",
    "local contract repository is required");
  assert(Number.isSafeInteger(input.repository.id) && input.repository.id > 0,
    "local contract repository.id must be a positive integer");
  assert(typeof input.repository.fullName === "string"
    && /^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/.test(input.repository.fullName),
  "local contract repository.fullName is invalid");
  assert(Number.isSafeInteger(input.issueNumber) && input.issueNumber > 0,
    "local contract issueNumber must be a positive integer");
  assert(typeof input.suite === "string" && SUITE_ID.test(input.suite),
    "local contract suite is invalid");
  assert(input.mode === "observe", "local contract mode must be observe");
  assert(input.fixSha === undefined
    || input.fixSha === null
    || (typeof input.fixSha === "string" && SHA.test(input.fixSha)),
  "local contract fixSha must be null or a 7-40 character hexadecimal commit SHA");
  assert(input.sourceUrl === undefined
    || (typeof input.sourceUrl === "string" && input.sourceUrl.startsWith("https://github.com/")),
  "local contract sourceUrl must be a GitHub HTTPS URL");

  return {
    schema: SCHEMA,
    repository: {
      id: input.repository.id,
      fullName: input.repository.fullName
    },
    issueNumber: input.issueNumber,
    suite: input.suite,
    mode: "observe",
    fixSha: input.fixSha?.toLowerCase() ?? null,
    sourceUrl: input.sourceUrl ?? null
  };
}

function contractKey(repositoryId, issueNumber) {
  return `${repositoryId}:${issueNumber}`;
}
