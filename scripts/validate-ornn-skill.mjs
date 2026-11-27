#!/usr/bin/env node
import { readdir, readFile, stat } from "node:fs/promises";
import { resolve } from "node:path";
import { parse } from "yaml";

const root = resolve("ornn/cma-issue-regression");
const skillPath = resolve(root, "SKILL.md");
const content = await readFile(skillPath, "utf8");
const match = content.match(/^---\n([\s\S]*?)\n---\n/);
if (!match) throw new Error("SKILL.md must start with YAML frontmatter");

const frontmatter = parse(match[1]);
assert(frontmatter.name === "cma-issue-regression", "skill name must match the root folder");
assert(frontmatter.version === "1.1", "skill version must be the quoted string 1.1");
assert(typeof frontmatter.description === "string" && frontmatter.description.length > 20,
  "skill description is required");
assert(frontmatter.metadata?.category === "mixed", "metadata.category must be mixed");
assert(frontmatter.metadata?.["output-type"] === "text", "metadata.output-type must be text");
assert(frontmatter.metadata?.runtime?.includes("node"), "metadata.runtime must include node");
assert(frontmatter.metadata?.["tool-list"]?.includes("nyxid_proxy"),
  "metadata.tool-list must include nyxid_proxy");
assert(Array.isArray(frontmatter.metadata?.tag) && frontmatter.metadata.tag.length > 0,
  "metadata.tag must be a non-empty array");

const allowed = new Set(["SKILL.md", "scripts", "references", "assets"]);
for (const entry of await readdir(root)) {
  assert(allowed.has(entry), `unsupported skill root entry: ${entry}`);
}
for (const relative of ["scripts/run-controller.mjs", "references/result-contract.md"]) {
  assert((await stat(resolve(root, relative))).isFile(), `missing required skill file: ${relative}`);
}

process.stdout.write(`${JSON.stringify({ valid: true, skill: frontmatter.name, version: frontmatter.version })}\n`);

function assert(condition, message) {
  if (!condition) throw new Error(message);
}
