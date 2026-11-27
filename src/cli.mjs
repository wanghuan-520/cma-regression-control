#!/usr/bin/env node
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { dirname } from "node:path";
import { loadConfig } from "./config.mjs";
import { normalizeClosedIssueEvent } from "./event.mjs";
import { loadCaseRegistry } from "./case-registry.mjs";
import { NyxidTransport } from "./nyxid-transport.mjs";
import { GitHubClient } from "./github-client.mjs";
import { handleClosedIssue } from "./controller.mjs";
import { ValidationError } from "./errors.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

async function main(argv) {
  const command = argv[0];
  const options = parseOptions(argv.slice(1));
  const configPath = resolve(options.config ?? resolve(ROOT, "config/local.example.json"));

  if (command === "validate-event") {
    const event = await readJson(options.event, "--event");
    print(normalizeClosedIssueEvent(event));
    return;
  }

  const config = await loadConfig(configPath);
  if (command === "validate-config") {
    print({ valid: true, config: redactConfig(config) });
    return;
  }

  const registry = await loadCaseRegistry(config.casesDirectory);
  if (command === "list-cases") {
    print({ cases: registry.list() });
    return;
  }

  if (command === "handle-event") {
    const event = await readJson(options.event, "--event");
    const transport = new NyxidTransport({ serviceSlug: config.github.serviceSlug });
    const github = new GitHubClient({
      transport,
      owner: config.repository.owner,
      repo: config.repository.name
    });
    const result = await handleClosedIssue({ event, config, github, registry, repositoryRoot: ROOT });
    print(result);
    return;
  }

  throw new ValidationError(
    "usage: node src/cli.mjs <validate-config|validate-event|list-cases|handle-event> [--config path] [--event path|-]"
  );
}

function parseOptions(args) {
  const options = {};
  for (let index = 0; index < args.length; index += 2) {
    const key = args[index];
    const value = args[index + 1];
    if (!key?.startsWith("--") || value === undefined) {
      throw new ValidationError(`invalid option near ${key ?? "end of arguments"}`);
    }
    options[key.slice(2)] = value;
  }
  return options;
}

async function readJson(path, optionName) {
  if (!path) throw new ValidationError(`${optionName} is required`);
  const content = path === "-" ? await readStdin() : await readFile(resolve(path), "utf8");
  return JSON.parse(content);
}

async function readStdin() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  return Buffer.concat(chunks).toString("utf8");
}

function redactConfig(config) {
  return {
    ...config,
    trustedContractAuthors: config.trustedContractAuthors.length > 0
      ? [`${config.trustedContractAuthors.length} configured`]
      : []
  };
}

function print(value) {
  process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
}

main(process.argv.slice(2)).catch((error) => {
  const output = {
    error: error.name ?? "Error",
    message: error.message,
    details: error.details
  };
  process.stderr.write(`${JSON.stringify(output, null, 2)}\n`);
  process.exitCode = error instanceof ValidationError || error instanceof SyntaxError ? 2 : 1;
});
