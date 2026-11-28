import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { pollClosedIssues } from "../src/poller.mjs";

const config = {
  repository: {
    owner: "ChronoAIProject",
    name: "cma",
    id: 1330597394,
    fullName: "ChronoAIProject/cma"
  },
  polling: { stateFile: "unused" },
  writeComments: false,
  allowReopen: false
};

function issue(number, closedAt, overrides = {}) {
  return {
    number,
    state: "closed",
    state_reason: "completed",
    closed_at: closedAt,
    updated_at: closedAt,
    html_url: `https://github.com/ChronoAIProject/cma/issues/${number}`,
    ...overrides
  };
}

class FakeGitHub {
  constructor(responses) {
    this.responses = [...responses];
    this.since = [];
  }

  async listClosedIssuesUpdatedSince(since) {
    this.since.push(since);
    return this.responses.shift() ?? [];
  }
}

test("first poll establishes a baseline without replaying historical Issues", async () => {
  const directory = await mkdtemp(resolve(tmpdir(), "cma-poller-"));
  const stateFile = resolve(directory, "state.json");
  const github = new FakeGitHub([[
    issue(4179, "2026-11-27T23:00:00.000Z"),
    issue(4180, "2026-11-28T00:00:01.000Z", { pull_request: { url: "fixture" } })
  ]]);
  const handled = [];

  try {
    const result = await pollClosedIssues({
      config,
      github,
      registry: {},
      localContracts: {},
      stateFile,
      now: () => new Date("2026-11-28T00:00:00.000Z"),
      processIssue: async ({ event }) => {
        handled.push(event.number);
        return { verdict: "pass", suite: "fixture", actions: ["no_write"] };
      }
    });

    assert.equal(result.initialized, true);
    assert.equal(result.candidates, 0);
    assert.deepEqual(handled, []);
    assert.equal(result.observation.startedAt, "2026-11-28T00:00:00.000Z");
    assert.equal(result.observation.writeComments, false);
    assert.equal(result.observation.allowReopen, false);
    const state = JSON.parse(await readFile(stateFile, "utf8"));
    assert.equal(state.cursorAt, "2026-11-28T00:00:00.000Z");
    assert.equal(state.processedGenerations.length, 0);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("subsequent polls process each close generation once", async () => {
  const directory = await mkdtemp(resolve(tmpdir(), "cma-poller-"));
  const stateFile = resolve(directory, "state.json");
  const close = "2026-11-28T00:30:00.000Z";
  const github = new FakeGitHub([[], [issue(4181, close)], [issue(4181, close)]]);
  const handled = [];
  const processIssue = async ({ event }) => {
    handled.push(event.delivery_id);
    return { verdict: "pass", suite: "staging-openapi", actions: ["would_create_comment"] };
  };

  try {
    await pollClosedIssues({
      config, github, registry: {}, localContracts: {}, stateFile, processIssue,
      now: () => new Date("2026-11-28T00:00:00.000Z")
    });
    const second = await pollClosedIssues({
      config, github, registry: {}, localContracts: {}, stateFile, processIssue,
      now: () => new Date("2026-11-28T01:00:00.000Z")
    });
    const third = await pollClosedIssues({
      config, github, registry: {}, localContracts: {}, stateFile, processIssue,
      now: () => new Date("2026-11-28T02:00:00.000Z")
    });

    assert.equal(second.processed.length, 1);
    assert.equal(second.processed[0].issueNumber, 4181);
    assert.equal(third.candidates, 0);
    assert.equal(handled.length, 1);
    assert.deepEqual(github.since, [
      "2026-11-28T00:00:00.000Z",
      "2026-11-28T00:00:00.000Z",
      "2026-11-28T01:00:00.000Z"
    ]);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("a failed generation is retried without advancing the polling cursor", async () => {
  const directory = await mkdtemp(resolve(tmpdir(), "cma-poller-"));
  const stateFile = resolve(directory, "state.json");
  const candidate = issue(4182, "2026-11-28T00:30:00.000Z");
  const github = new FakeGitHub([[], [candidate], [candidate]]);
  let attempts = 0;

  try {
    await pollClosedIssues({
      config, github, registry: {}, localContracts: {}, stateFile,
      now: () => new Date("2026-11-28T00:00:00.000Z"),
      processIssue: async () => ({ verdict: "pass", actions: [] })
    });
    const failed = await pollClosedIssues({
      config, github, registry: {}, localContracts: {}, stateFile,
      now: () => new Date("2026-11-28T01:00:00.000Z"),
      processIssue: async () => {
        attempts += 1;
        throw new Error("fixture failure");
      }
    });
    const afterFailure = JSON.parse(await readFile(stateFile, "utf8"));
    assert.equal(failed.cursorAdvanced, false);
    assert.equal(afterFailure.cursorAt, "2026-11-28T00:00:00.000Z");

    const retried = await pollClosedIssues({
      config, github, registry: {}, localContracts: {}, stateFile,
      now: () => new Date("2026-11-28T02:00:00.000Z"),
      processIssue: async () => {
        attempts += 1;
        return { verdict: "pass", suite: "fixture", actions: ["no_write"] };
      }
    });
    assert.equal(retried.processed.length, 1);
    assert.equal(attempts, 2);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("a polling gap restarts the continuous observation window", async () => {
  const directory = await mkdtemp(resolve(tmpdir(), "cma-poller-"));
  const stateFile = resolve(directory, "state.json");
  const github = new FakeGitHub([[], []]);

  try {
    await pollClosedIssues({
      config, github, registry: {}, localContracts: {}, stateFile,
      now: () => new Date("2026-11-28T00:00:00.000Z"),
      processIssue: async () => ({ verdict: "pass", actions: [] })
    });
    const afterGap = await pollClosedIssues({
      config, github, registry: {}, localContracts: {}, stateFile,
      now: () => new Date("2026-11-28T02:00:00.000Z"),
      processIssue: async () => ({ verdict: "pass", actions: [] })
    });

    assert.equal(afterGap.observation.firstStartedAt, "2026-11-28T00:00:00.000Z");
    assert.equal(afterGap.observation.startedAt, "2026-11-28T02:00:00.000Z");
    assert.equal(afterGap.observation.successfulPolls, 1);
    assert.equal(afterGap.observation.elapsedHours, 0);
    assert.equal(afterGap.observation.complete, false);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
