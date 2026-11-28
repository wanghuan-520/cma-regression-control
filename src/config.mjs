import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { assert } from "./errors.mjs";

const ASSOCIATIONS = new Set(["OWNER", "MEMBER", "COLLABORATOR"]);
const SUITE_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export async function loadConfig(path) {
  const absolutePath = resolve(path);
  const parsed = JSON.parse(await readFile(absolutePath, "utf8"));
  return validateConfig(parsed, { configDirectory: dirname(absolutePath) });
}

export function validateConfig(input, { configDirectory = process.cwd() } = {}) {
  assert(input && typeof input === "object" && !Array.isArray(input), "config must be an object");
  const repository = input.repository;
  assert(repository && typeof repository === "object", "config.repository is required");
  assert(typeof repository.owner === "string" && repository.owner.length > 0, "repository.owner is required");
  assert(typeof repository.name === "string" && repository.name.length > 0, "repository.name is required");
  assert(Number.isSafeInteger(repository.id) && repository.id > 0, "repository.id must be a positive integer");

  assert(typeof input.github?.serviceSlug === "string" && input.github.serviceSlug.length > 0,
    "github.serviceSlug is required");
  const stagingOrigin = new URL(input.staging?.origin);
  assert(stagingOrigin.protocol === "https:", "staging.origin must use HTTPS");
  assert(stagingOrigin.username === "" && stagingOrigin.password === "", "staging.origin cannot contain credentials");

  assert(typeof input.casesDirectory === "string" && input.casesDirectory.length > 0,
    "casesDirectory is required");
  assert(typeof input.localContractsDirectory === "string" && input.localContractsDirectory.length > 0,
    "localContractsDirectory is required");
  assert(typeof input.polling?.stateFile === "string" && input.polling.stateFile.length > 0,
    "polling.stateFile is required");
  const observationSuite = input.observationSuite ?? null;
  assert(observationSuite === null
    || (typeof observationSuite === "string" && SUITE_ID.test(observationSuite)),
  "observationSuite must be null or a kebab-case suite id");
  assert(Array.isArray(input.trustedContractAuthors), "trustedContractAuthors must be an array");
  assert(input.trustedContractAuthors.every((value) => typeof value === "string" && value.length > 0),
    "trustedContractAuthors must contain non-empty strings");
  assert(Array.isArray(input.trustedAuthorAssociations) && input.trustedAuthorAssociations.length > 0,
    "trustedAuthorAssociations must be a non-empty array");
  assert(input.trustedAuthorAssociations.every((value) => ASSOCIATIONS.has(value)),
    "trustedAuthorAssociations contains an unsupported value");
  assert(typeof input.writeComments === "boolean", "writeComments must be boolean");
  assert(typeof input.allowReopen === "boolean", "allowReopen must be boolean");
  assert(!input.allowReopen || input.writeComments,
    "allowReopen requires writeComments so failure evidence is recorded before reopening");
  assert(Number.isSafeInteger(input.runnerTimeoutMs) && input.runnerTimeoutMs >= 1000,
    "runnerTimeoutMs must be an integer of at least 1000");
  assert(Number.isSafeInteger(input.requiredFailureConfirmations)
    && input.requiredFailureConfirmations >= 1
    && input.requiredFailureConfirmations <= 5,
  "requiredFailureConfirmations must be between 1 and 5");

  return {
    repository: {
      owner: repository.owner,
      name: repository.name,
      id: repository.id,
      fullName: `${repository.owner}/${repository.name}`
    },
    github: { serviceSlug: input.github.serviceSlug },
    staging: { origin: stagingOrigin.origin },
    casesDirectory: resolve(configDirectory, "..", input.casesDirectory),
    localContractsDirectory: resolve(configDirectory, "..", input.localContractsDirectory),
    polling: {
      stateFile: resolve(configDirectory, "..", input.polling.stateFile),
      intervalMinutes: 60,
      observationHours: 48
    },
    observationSuite,
    trustedContractAuthors: input.trustedContractAuthors.map((value) => value.toLowerCase()),
    trustedAuthorAssociations: [...input.trustedAuthorAssociations],
    writeComments: input.writeComments,
    allowReopen: input.allowReopen,
    runnerTimeoutMs: input.runnerTimeoutMs,
    requiredFailureConfirmations: input.requiredFailureConfirmations
  };
}
