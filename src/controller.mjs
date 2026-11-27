import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { normalizeClosedIssueEvent, matchesConfiguredRepository } from "./event.mjs";
import { parseLatestTrustedContract } from "./contracts.mjs";
import { aggregateAttempts, buildMatchesFix, observedStagingBuild } from "./verdict.mjs";
import { executeCase } from "./runner.mjs";
import { upsertResultComment, updateResultComment } from "./comment.mjs";

const DEFAULT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

export async function handleClosedIssue({
  event: rawEvent,
  config,
  github,
  registry,
  localContracts = null,
  runAttempt = executeCase,
  repositoryRoot = DEFAULT_ROOT
}) {
  const event = normalizeClosedIssueEvent(rawEvent);
  if (!matchesConfiguredRepository(event, config.repository)) {
    return skippedResult(event, config, "event repository does not match the configured repository");
  }

  const issue = await github.getIssue(event.issueNumber);
  if (issue.pull_request) {
    return skippedResult(event, config, "pull requests are not handled by the issue regression controller");
  }
  if (issue.state !== "closed" || !issue.closed_at) {
    return skippedResult(event, config, "issue is no longer closed");
  }

  const closeGeneration = issue.closed_at;
  let comments = await github.listIssueComments(event.issueNumber);
  const base = createResult(event, config, closeGeneration);

  if (issue.state_reason !== "completed") {
    return writeTerminalResult({
      github,
      comments,
      config,
      closeGeneration,
      result: { ...base, verdict: "skipped", detail: `state_reason=${issue.state_reason ?? "unknown"}` }
    });
  }
  if ((issue.labels ?? []).some((label) => (label.name ?? label) === "regression:skip")) {
    return writeTerminalResult({
      github,
      comments,
      config,
      closeGeneration,
      result: { ...base, verdict: "skipped", detail: "regression:skip label is present" }
    });
  }

  let contract;
  try {
    contract = parseLatestTrustedContract(comments, {
      authors: config.trustedContractAuthors,
      associations: config.trustedAuthorAssociations
    });
  } catch (error) {
    return writeTerminalResult({
      github,
      comments,
      config,
      closeGeneration,
      result: { ...base, verdict: "inconclusive", detail: `invalid regression contract: ${error.message}` }
    });
  }

  const localContract = contract
    ? null
    : localContracts?.get(config.repository.id, event.issueNumber) ?? null;
  const selection = contract
    ? {
        source: "trusted_contract",
        suite: contract.suite,
        mode: contract.mode,
        fixSha: contract.fixSha
      }
    : localContract
      ? {
          source: "local_contract",
          suite: localContract.suite,
          mode: "observe",
          fixSha: localContract.fixSha
        }
    : config.observationSuite
      ? {
          source: "local_observation",
          suite: config.observationSuite,
          mode: "observe",
          fixSha: null
        }
      : null;

  if (!selection) {
    return writeTerminalResult({
      github,
      comments,
      config,
      closeGeneration,
      result: { ...base, verdict: "blocked_no_test_spec", detail: "no trusted cma-regression-contract:v1 comment was found" }
    });
  }

  const caseDefinition = registry.get(selection.suite);
  if (!caseDefinition) {
    return writeTerminalResult({
      github,
      comments,
      config,
      closeGeneration,
      result: {
        ...base,
        suite: selection.suite,
        verdict: "blocked_unknown_suite",
        detail: `suite ${selection.suite} is not present in the local case registry`,
        testSelection: { source: selection.source }
      }
    });
  }

  const attempts = [];
  for (let index = 0; index < caseDefinition.policy.maxAttempts; index += 1) {
    const attempt = await runAttempt({
      caseDefinition,
      context: {
        repository: config.repository.fullName,
        issueNumber: event.issueNumber,
        stagingOrigin: config.staging.origin,
        fixSha: selection.fixSha
      },
      repositoryRoot,
      defaultTimeoutMs: config.runnerTimeoutMs
    });
    attempts.push({ ...attempt, attempt: index + 1 });
    if (attempt.verdict === "pass") break;
  }

  const requiredFailures = caseDefinition.policy.requiredFailureConfirmations
    ?? config.requiredFailureConfirmations;
  let verdict = aggregateAttempts(attempts, requiredFailures);
  const stagingBuild = observedStagingBuild(attempts);
  let detail = summarizeAttempts(attempts);

  if (selection.fixSha && !buildMatchesFix(stagingBuild, selection.fixSha)) {
    verdict = "waiting_for_deployment";
    detail = `expected staging build ${selection.fixSha}; observed ${stagingBuild ?? "no build identity"}`;
  }

  const result = {
    ...base,
    suite: selection.suite,
    verdict,
    detail,
    attempts,
    stagingBuild,
    testSelection: { source: selection.source },
    localContract: localContract
      ? {
          mode: "observe",
          file: localContract.file,
          sourceUrl: localContract.sourceUrl
        }
      : null,
    contract: contract
      ? {
          mode: contract.mode,
          fixSha: contract.fixSha,
          author: contract.author,
          commentId: contract.commentId
        }
      : null
  };

  comments = await github.listIssueComments(event.issueNumber);
  let selectionStable = false;
  try {
    const latestContract = parseLatestTrustedContract(comments, {
      authors: config.trustedContractAuthors,
      associations: config.trustedAuthorAssociations
    });
    selectionStable = contract
      ? sameContract(contract, latestContract)
      : latestContract === null;
  } catch {
    selectionStable = false;
  }
  if (!selectionStable) {
    result.verdict = "inconclusive";
    result.detail = contract
      ? "the trusted regression contract changed while the regression was running"
      : "a trusted regression contract appeared while the local regression selection was running";
    result.actions.push(contract
      ? "contract_changed_no_reopen"
      : selection.source === "local_contract"
        ? "local_contract_superseded_no_reopen"
        : "observation_selection_changed_no_reopen");
  }

  if (!await isRegressionEligibleGeneration(github, event.issueNumber, closeGeneration)) {
    return staleResult(result, "stale_generation_no_write");
  }

  const mayReopen = result.verdict === "product_fail"
    && selection.source === "trusted_contract"
    && selectionStable
    && contract.mode === "auto"
    && config.allowReopen;
  result.reopenPlanned = mayReopen;
  const comment = await upsertResultComment({
    github,
    comments,
    result,
    writeComments: config.writeComments
  });
  result.actions.push(comment.action);

  if (!mayReopen) {
    return result;
  }
  if (!comment.commentId) {
    throw new Error("refusing to reopen without a confirmed GitHub comment ID");
  }
  if (!await isRegressionEligibleGeneration(github, event.issueNumber, closeGeneration)) {
    Object.assign(result, staleResult(result, "stale_generation_no_reopen"), { reopenPlanned: false });
    await updateResultComment({ github, commentId: comment.commentId, result });
    result.actions.push("updated_comment_after_stale_generation");
    return result;
  }

  const reopened = await github.reopenIssue(event.issueNumber);
  if (reopened.state !== "open") {
    throw new Error("GitHub did not confirm the issue as open after the reopen request");
  }
  result.reopened = true;
  result.reopenPlanned = false;
  result.actions.push("reopened_issue");
  try {
    await updateResultComment({ github, commentId: comment.commentId, result });
    result.actions.push("updated_comment_after_reopen");
  } catch (error) {
    result.actions.push("comment_update_after_reopen_failed");
    result.postActionWarning = `issue reopened but final comment update failed: ${error.message}`;
  }
  return result;
}

function createResult(event, config, closeGeneration) {
  return {
    schema: "cma-regression-result/v1",
    issue: { repository: config.repository.fullName, number: event.issueNumber },
    deliveryId: event.deliveryId,
    closeGeneration,
    suite: null,
    verdict: "inconclusive",
    detail: null,
    attempts: [],
    stagingBuild: null,
    reopened: false,
    reopenPlanned: false,
    actions: []
  };
}

function skippedResult(event, config, detail) {
  return {
    ...createResult(event, config, null),
    verdict: "skipped",
    detail,
    actions: ["no_write"]
  };
}

async function writeTerminalResult({ github, comments, config, closeGeneration, result }) {
  if (config.writeComments) {
    comments = await github.listIssueComments(result.issue.number);
    if (!await isCurrentCloseGeneration(github, result.issue.number, closeGeneration)) {
      return staleResult(result, "stale_generation_no_write");
    }
  }
  const comment = await upsertResultComment({
    github,
    comments,
    result,
    writeComments: config.writeComments
  });
  result.actions.push(comment.action);
  return result;
}

async function isCurrentCloseGeneration(github, issueNumber, closeGeneration) {
  const current = await github.getIssue(issueNumber);
  return current.state === "closed" && current.closed_at === closeGeneration;
}

async function isRegressionEligibleGeneration(github, issueNumber, closeGeneration) {
  const current = await github.getIssue(issueNumber);
  return current.state === "closed"
    && current.closed_at === closeGeneration
    && current.state_reason === "completed"
    && !(current.labels ?? []).some((label) => (label.name ?? label) === "regression:skip");
}

function sameContract(left, right) {
  return Boolean(right)
    && left.commentId === right.commentId
    && left.suite === right.suite
    && left.mode === right.mode
    && left.fixSha === right.fixSha;
}

function staleResult(result, action) {
  return {
    ...result,
    verdict: "stale_generation",
    detail: "issue state or close generation changed while the regression was running",
    actions: [...result.actions, action]
  };
}

function summarizeAttempts(attempts) {
  return attempts
    .map((attempt) => `attempt ${attempt.attempt}: ${attempt.verdict}${attempt.assertion ? ` (${attempt.assertion})` : ""}`)
    .join("; ");
}
