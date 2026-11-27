import test from "node:test";
import assert from "node:assert/strict";
import { handleClosedIssue } from "../src/controller.mjs";

const closeGeneration = "2026-11-27T13:38:00Z";
const event = {
  delivery_id: "delivery-1",
  event: "issues",
  action: "closed",
  repository: { id: 1330597394, full_name: "ChronoAIProject/cma" },
  number: 4106,
  state: "closed"
};
const config = {
  repository: { owner: "ChronoAIProject", name: "cma", id: 1330597394, fullName: "ChronoAIProject/cma" },
  staging: { origin: "https://cma-staging.nyxid.ai" },
  trustedContractAuthors: ["maintainer"],
  trustedAuthorAssociations: ["MEMBER"],
  writeComments: true,
  allowReopen: true,
  runnerTimeoutMs: 10000,
  requiredFailureConfirmations: 2
};
const caseDefinition = {
  id: "staging-openapi",
  policy: { maxAttempts: 2, requiredFailureConfirmations: 2 },
  runner: { command: ["unused"], timeoutMs: 10000 }
};
const registry = { get: (id) => id === caseDefinition.id ? caseDefinition : null };
const localContract = {
  file: "issue-4106.json",
  repository: { id: 1330597394, fullName: "ChronoAIProject/cma" },
  issueNumber: 4106,
  suite: "staging-openapi",
  mode: "observe",
  fixSha: null,
  sourceUrl: "https://github.com/ChronoAIProject/cma/issues/4106"
};
const localContracts = { get: () => localContract };

function issue(overrides = {}) {
  return {
    number: 4106,
    state: "closed",
    state_reason: "completed",
    closed_at: closeGeneration,
    labels: [{ name: "type:bug" }],
    ...overrides
  };
}

function contractComment(mode = "auto") {
  return {
    id: 10,
    body: `<!-- cma-regression-contract:v1 {"suite":"staging-openapi","mode":"${mode}"} -->`,
    user: { login: "maintainer" },
    author_association: "MEMBER",
    created_at: "2026-11-27T13:39:00Z"
  };
}

class FakeGitHub {
  constructor({ issueSequence = [issue(), issue()], comments = [contractComment()] } = {}) {
    this.issueSequence = [...issueSequence];
    this.comments = [...comments];
    this.log = [];
  }
  async getIssue() {
    this.log.push("get_issue");
    return this.issueSequence.length > 1 ? this.issueSequence.shift() : this.issueSequence[0];
  }
  async listIssueComments() {
    this.log.push("list_comments");
    return this.comments;
  }
  async createIssueComment(_number, body) {
    this.log.push("create_comment");
    const created = { id: 99, body };
    this.comments.push(created);
    return created;
  }
  async updateIssueComment(id, body) {
    this.log.push("update_comment");
    if (this.failFinalCommentUpdate && this.log.includes("reopen_issue")) {
      throw new Error("fixture update failure");
    }
    return { id, body };
  }
  async reopenIssue() {
    this.log.push("reopen_issue");
    return { state: "open" };
  }
}

function attempts(...verdicts) {
  let index = 0;
  return async () => ({
    verdict: verdicts[index++] ?? verdicts.at(-1),
    assertion: "fixture_assertion",
    detail: "fixture detail",
    stagingBuild: null,
    evidence: ["fixture evidence"]
  });
}

test("pass writes a conclusion and keeps the issue closed", async () => {
  const github = new FakeGitHub();
  const result = await handleClosedIssue({
    event,
    config,
    github,
    registry,
    runAttempt: attempts("pass")
  });
  assert.equal(result.verdict, "pass");
  assert.equal(result.reopened, false);
  assert.equal(github.log.includes("reopen_issue"), false);
  assert.equal(github.log.includes("create_comment"), true);
});

test("two confirmed failures comment before reopening and then update the comment", async () => {
  const github = new FakeGitHub();
  const result = await handleClosedIssue({
    event,
    config,
    github,
    registry,
    runAttempt: attempts("product_fail", "product_fail")
  });
  assert.equal(result.verdict, "product_fail");
  assert.equal(result.reopened, true);
  assert.deepEqual(
    github.log.slice(-5),
    ["get_issue", "create_comment", "get_issue", "reopen_issue", "update_comment"]
  );
});

test("a generation change after the failure comment prevents reopen", async () => {
  const github = new FakeGitHub({
    issueSequence: [issue(), issue(), issue({ closed_at: "2026-11-27T14:00:00Z" })]
  });
  const result = await handleClosedIssue({
    event,
    config,
    github,
    registry,
    runAttempt: attempts("product_fail", "product_fail")
  });
  assert.equal(result.verdict, "stale_generation");
  assert.equal(github.log.includes("reopen_issue"), false);
  assert.deepEqual(github.log.slice(-2), ["get_issue", "update_comment"]);
});

test("a failed final comment update preserves the confirmed reopen result", async () => {
  const github = new FakeGitHub();
  github.failFinalCommentUpdate = true;
  const result = await handleClosedIssue({
    event,
    config,
    github,
    registry,
    runAttempt: attempts("product_fail", "product_fail")
  });
  assert.equal(result.reopened, true);
  assert.match(result.postActionWarning, /final comment update failed/);
  assert.equal(result.actions.includes("comment_update_after_reopen_failed"), true);
});

test("infrastructure failures never reopen", async () => {
  const github = new FakeGitHub();
  const result = await handleClosedIssue({
    event,
    config,
    github,
    registry,
    runAttempt: attempts("infra_error", "infra_error")
  });
  assert.equal(result.verdict, "infra_error");
  assert.equal(github.log.includes("reopen_issue"), false);
});

test("observe contracts never reopen even after confirmed product failure", async () => {
  const github = new FakeGitHub({ comments: [contractComment("observe")] });
  const result = await handleClosedIssue({
    event,
    config,
    github,
    registry,
    runAttempt: attempts("product_fail", "product_fail")
  });
  assert.equal(result.verdict, "product_fail");
  assert.equal(result.reopened, false);
});

test("the local observation suite runs without a contract and never reopens", async () => {
  const github = new FakeGitHub({ comments: [] });
  const result = await handleClosedIssue({
    event,
    config: { ...config, observationSuite: "staging-openapi" },
    github,
    registry,
    runAttempt: attempts("product_fail", "product_fail")
  });
  assert.equal(result.verdict, "product_fail");
  assert.equal(result.testSelection.source, "local_observation");
  assert.equal(result.contract, null);
  assert.equal(result.reopened, false);
  assert.equal(github.log.includes("create_comment"), true);
  assert.equal(github.log.includes("reopen_issue"), false);
});

test("an Issue-specific local contract is observe-only and can never reopen", async () => {
  const github = new FakeGitHub({ comments: [] });
  const result = await handleClosedIssue({
    event,
    config,
    github,
    registry,
    localContracts,
    runAttempt: attempts("product_fail", "product_fail")
  });
  assert.equal(result.verdict, "product_fail");
  assert.equal(result.testSelection.source, "local_contract");
  assert.equal(result.localContract.file, "issue-4106.json");
  assert.equal(result.reopened, false);
  assert.equal(result.reopenPlanned, false);
  assert.equal(github.log.includes("reopen_issue"), false);
});

test("a trusted contract appearing during a local contract run invalidates the result", async () => {
  const github = new FakeGitHub({ comments: [] });
  const runAttempt = async () => {
    github.comments = [contractComment("observe")];
    return {
      verdict: "pass",
      assertion: "fixture_assertion",
      detail: "fixture detail",
      stagingBuild: null,
      evidence: ["fixture evidence"]
    };
  };
  const result = await handleClosedIssue({
    event,
    config,
    github,
    registry,
    localContracts,
    runAttempt
  });
  assert.equal(result.verdict, "inconclusive");
  assert.equal(result.actions.includes("local_contract_superseded_no_reopen"), true);
  assert.equal(github.log.includes("reopen_issue"), false);
});

test("zero-write observation reports evidence without changing the issue", async () => {
  const github = new FakeGitHub({ comments: [] });
  const result = await handleClosedIssue({
    event,
    config: {
      ...config,
      observationSuite: "staging-openapi",
      writeComments: false,
      allowReopen: false
    },
    github,
    registry,
    runAttempt: attempts("pass")
  });
  assert.equal(result.verdict, "pass");
  assert.equal(result.actions.includes("would_create_comment"), true);
  assert.equal(github.log.includes("create_comment"), false);
  assert.equal(github.log.includes("reopen_issue"), false);
});

test("a contract appearing during local observation invalidates the baseline result", async () => {
  const github = new FakeGitHub({ comments: [] });
  const runAttempt = async () => {
    github.comments = [contractComment("observe")];
    return {
      verdict: "pass",
      assertion: "fixture_assertion",
      detail: "fixture detail",
      stagingBuild: null,
      evidence: ["fixture evidence"]
    };
  };
  const result = await handleClosedIssue({
    event,
    config: { ...config, observationSuite: "staging-openapi" },
    github,
    registry,
    runAttempt
  });
  assert.equal(result.verdict, "inconclusive");
  assert.equal(result.actions.includes("observation_selection_changed_no_reopen"), true);
  assert.equal(github.log.includes("reopen_issue"), false);
});

test("a contract change during execution prevents reopen", async () => {
  const github = new FakeGitHub();
  let attempt = 0;
  const runAttempt = async () => {
    attempt += 1;
    if (attempt === 1) github.comments = [contractComment("observe")];
    return {
      verdict: "product_fail",
      assertion: "fixture_assertion",
      detail: "fixture detail",
      stagingBuild: null,
      evidence: ["fixture evidence"]
    };
  };
  const result = await handleClosedIssue({ event, config, github, registry, runAttempt });
  assert.equal(result.verdict, "inconclusive");
  assert.equal(result.actions.includes("contract_changed_no_reopen"), true);
  assert.equal(github.log.includes("reopen_issue"), false);
});

test("a skip label added during execution prevents result writes", async () => {
  const github = new FakeGitHub({
    issueSequence: [issue(), issue({ labels: [{ name: "regression:skip" }] })]
  });
  const result = await handleClosedIssue({
    event,
    config,
    github,
    registry,
    runAttempt: attempts("product_fail", "product_fail")
  });
  assert.equal(result.verdict, "stale_generation");
  assert.equal(github.log.includes("create_comment"), false);
  assert.equal(github.log.includes("reopen_issue"), false);
});

test("a changed close generation discards the result without writing", async () => {
  const github = new FakeGitHub({
    issueSequence: [issue(), issue({ closed_at: "2026-11-27T14:00:00Z" })]
  });
  const result = await handleClosedIssue({
    event,
    config,
    github,
    registry,
    runAttempt: attempts("product_fail", "product_fail")
  });
  assert.equal(result.verdict, "stale_generation");
  assert.equal(github.log.includes("create_comment"), false);
  assert.equal(github.log.includes("reopen_issue"), false);
});

test("a repeated delivery updates the generation-specific comment", async () => {
  const marker = `<!-- cma-regression:v1 repository=ChronoAIProject/cma issue=4106 close_generation=${closeGeneration} -->`;
  const github = new FakeGitHub({
    comments: [contractComment(), { id: 20, body: marker, user: { login: "bot" } }]
  });
  const result = await handleClosedIssue({
    event,
    config: { ...config, allowReopen: false },
    github,
    registry,
    runAttempt: attempts("pass")
  });
  assert.equal(result.verdict, "pass");
  assert.equal(github.log.includes("update_comment"), true);
  assert.equal(github.log.includes("create_comment"), false);
});
