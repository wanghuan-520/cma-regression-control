import { readdir, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { assert } from "./errors.mjs";

const CASE_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export async function loadCaseRegistry(directory) {
  const entries = (await readdir(directory, { withFileTypes: true }))
    .filter((entry) => entry.isFile() && entry.name.endsWith(".json"))
    .sort((left, right) => left.name.localeCompare(right.name));
  const cases = new Map();

  for (const entry of entries) {
    const definition = validateCaseDefinition(JSON.parse(
      await readFile(resolve(directory, entry.name), "utf8")
    ));
    assert(!cases.has(definition.id), `duplicate case id: ${definition.id}`);
    cases.set(definition.id, definition);
  }

  return {
    get(id) {
      return cases.get(id) ?? null;
    },
    list() {
      return [...cases.values()];
    }
  };
}

export function validateCaseDefinition(input) {
  assert(input && typeof input === "object" && !Array.isArray(input), "case definition must be an object");
  assert(typeof input.id === "string" && CASE_ID.test(input.id), "case id must be kebab-case");
  assert(typeof input.description === "string" && input.description.length > 0, "case description is required");
  assert(input.runner && typeof input.runner === "object", "case runner is required");
  assert(Array.isArray(input.runner.command) && input.runner.command.length > 0,
    "runner.command must be a non-empty array");
  assert(input.runner.command.every((part) => typeof part === "string" && part.length > 0),
    "runner.command must contain non-empty strings");
  assert(input.runner.timeoutMs === undefined
    || (Number.isSafeInteger(input.runner.timeoutMs) && input.runner.timeoutMs >= 1000),
  "runner.timeoutMs must be at least 1000");

  const maxAttempts = input.policy?.maxAttempts ?? 2;
  const requiredFailureConfirmations = input.policy?.requiredFailureConfirmations ?? 2;
  assert(Number.isSafeInteger(maxAttempts) && maxAttempts >= 1 && maxAttempts <= 5,
    "policy.maxAttempts must be between 1 and 5");
  assert(Number.isSafeInteger(requiredFailureConfirmations)
    && requiredFailureConfirmations >= 1
    && requiredFailureConfirmations <= maxAttempts,
  "policy.requiredFailureConfirmations must be between 1 and maxAttempts");

  return {
    id: input.id,
    description: input.description,
    runner: {
      command: [...input.runner.command],
      timeoutMs: input.runner.timeoutMs ?? null
    },
    policy: { maxAttempts, requiredFailureConfirmations }
  };
}
