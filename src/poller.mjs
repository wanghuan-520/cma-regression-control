import { mkdir, open, readFile, rename, unlink } from "node:fs/promises";
import { dirname } from "node:path";
import { handleClosedIssue } from "./controller.mjs";

const STATE_SCHEMA = "cma-closed-issue-poller/v1";
const RESULT_SCHEMA = "cma-closed-issue-poll-result/v1";
const OBSERVATION_HOURS = 48;
const POLL_INTERVAL_MINUTES = 60;
const MAX_POLL_GAP_MINUTES = 90;
const MAX_SUCCESSFUL_POLL_HISTORY = 5000;
const MAX_PROCESSED_GENERATIONS = 5000;

export async function pollClosedIssues({
  config,
  github,
  registry,
  localContracts,
  repositoryRoot,
  stateFile = config.polling.stateFile,
  processIssue = handleClosedIssue,
  now = () => new Date()
}) {
  const pollStartedAt = toIso(now(), "poll start time");
  const releaseLock = await acquireLock(stateFile, pollStartedAt);

  try {
    const existing = await readState(stateFile);
    const initialized = existing === null;
    const state = existing ?? createState(config, pollStartedAt);
    state.successfulPolls ??= state.lastSuccessfulPollAt
      ? [state.lastSuccessfulPollAt]
      : [];
    validateState(state, config);

    const since = state.cursorAt;
    const issues = await github.listClosedIssuesUpdatedSince(since);
    if (!Array.isArray(issues)) {
      throw new Error("GitHub closed Issue query did not return an array");
    }

    const processedKeys = new Set(state.processedGenerations.map(generationKey));
    const candidates = issues
      .filter((issue) => isCandidate(issue, state.baselineAt))
      .filter((issue) => !processedKeys.has(generationKey({
        issueNumber: issue.number,
        closedAt: issue.closed_at
      })))
      .sort(compareCandidates);

    const results = [];
    const errors = [];
    for (const issue of candidates) {
      try {
        const result = await processIssue({
          event: createPollingEvent(config, issue),
          config,
          github,
          registry,
          localContracts,
          repositoryRoot
        });
        const processedAt = toIso(now(), "processed time");
        state.processedGenerations.push({
          issueNumber: issue.number,
          closedAt: issue.closed_at,
          processedAt,
          verdict: result.verdict
        });
        state.processedGenerations = state.processedGenerations.slice(-MAX_PROCESSED_GENERATIONS);
        results.push({
          issueNumber: issue.number,
          closedAt: issue.closed_at,
          verdict: result.verdict,
          suite: result.suite,
          actions: result.actions
        });
        await writeState(stateFile, state);
      } catch (error) {
        errors.push({
          issueNumber: issue.number,
          closedAt: issue.closed_at,
          error: error.name ?? "Error",
          message: String(error.message ?? error).slice(0, 1000)
        });
      }
    }

    state.lastAttemptAt = pollStartedAt;
    if (errors.length === 0) {
      state.cursorAt = pollStartedAt;
      state.lastSuccessfulPollAt = pollStartedAt;
      state.observationStartedAt ??= pollStartedAt;
      if (state.successfulPolls.at(-1) !== pollStartedAt) {
        state.successfulPolls.push(pollStartedAt);
        state.successfulPolls = state.successfulPolls.slice(-MAX_SUCCESSFUL_POLL_HISTORY);
      }
    }
    await writeState(stateFile, state);

    return {
      schema: RESULT_SCHEMA,
      initialized,
      pollStartedAt,
      nextPollAt: addMinutes(pollStartedAt, POLL_INTERVAL_MINUTES),
      queriedSince: since,
      discovered: issues.length,
      candidates: candidates.length,
      processed: results,
      errors,
      cursorAdvanced: errors.length === 0,
      stateFile,
      observation: observationStatus(state, pollStartedAt, config)
    };
  } finally {
    await releaseLock();
  }
}

function createState(config, pollStartedAt) {
  return {
    schema: STATE_SCHEMA,
    repository: {
      id: config.repository.id,
      fullName: config.repository.fullName
    },
    baselineAt: pollStartedAt,
    cursorAt: pollStartedAt,
    observationStartedAt: null,
    lastAttemptAt: null,
    lastSuccessfulPollAt: null,
    successfulPolls: [],
    processedGenerations: []
  };
}

function validateState(state, config) {
  if (!state || state.schema !== STATE_SCHEMA) {
    throw new Error(`poll state must use schema ${STATE_SCHEMA}`);
  }
  if (state.repository?.id !== config.repository.id
      || state.repository?.fullName?.toLowerCase() !== config.repository.fullName.toLowerCase()) {
    throw new Error("poll state repository does not match the configured repository");
  }
  for (const [field, value] of [
    ["baselineAt", state.baselineAt],
    ["cursorAt", state.cursorAt]
  ]) {
    toIso(value, `poll state ${field}`);
  }
  if (state.observationStartedAt !== null) {
    toIso(state.observationStartedAt, "poll state observationStartedAt");
  }
  if (!Array.isArray(state.processedGenerations)) {
    throw new Error("poll state processedGenerations must be an array");
  }
  if (!Array.isArray(state.successfulPolls)) {
    throw new Error("poll state successfulPolls must be an array");
  }
  for (const timestamp of state.successfulPolls) {
    toIso(timestamp, "poll state successful poll timestamp");
  }
  for (const item of state.processedGenerations) {
    if (!Number.isSafeInteger(item.issueNumber) || item.issueNumber < 1) {
      throw new Error("poll state contains an invalid Issue number");
    }
    toIso(item.closedAt, "poll state close generation");
  }
}

function isCandidate(issue, baselineAt) {
  if (!issue || issue.pull_request || issue.state !== "closed") return false;
  if (!Number.isSafeInteger(issue.number) || issue.number < 1 || !issue.closed_at) return false;
  const closedAt = Date.parse(issue.closed_at);
  return Number.isFinite(closedAt) && closedAt >= Date.parse(baselineAt);
}

function compareCandidates(left, right) {
  return Date.parse(left.closed_at) - Date.parse(right.closed_at) || left.number - right.number;
}

function createPollingEvent(config, issue) {
  return {
    event: "issues",
    action: "closed",
    delivery_id: `poll:${config.repository.id}:${issue.number}:${issue.closed_at}`,
    repository: {
      id: config.repository.id,
      full_name: config.repository.fullName
    },
    number: issue.number,
    state: "closed",
    html_url: issue.html_url
  };
}

function generationKey(item) {
  return `${item.issueNumber}:${item.closedAt}`;
}

function observationStatus(state, pollStartedAt, config) {
  const successfulPolls = [...new Set(state.successfulPolls)]
    .sort((left, right) => Date.parse(left) - Date.parse(right));
  let continuousStartedAt = successfulPolls[0] ?? null;
  for (let index = 1; index < successfulPolls.length; index += 1) {
    const gapMinutes = (Date.parse(successfulPolls[index]) - Date.parse(successfulPolls[index - 1])) / 60_000;
    if (gapMinutes > MAX_POLL_GAP_MINUTES) {
      continuousStartedAt = successfulPolls[index];
    }
  }
  const continuousPolls = continuousStartedAt === null
    ? 0
    : successfulPolls.filter((timestamp) => Date.parse(timestamp) >= Date.parse(continuousStartedAt)).length;
  const elapsedHours = continuousStartedAt === null
    ? 0
    : Math.max(0, (Date.parse(pollStartedAt) - Date.parse(continuousStartedAt)) / 3_600_000);
  return {
    startedAt: continuousStartedAt,
    firstStartedAt: state.observationStartedAt,
    requiredHours: OBSERVATION_HOURS,
    pollIntervalMinutes: POLL_INTERVAL_MINUTES,
    maxAllowedGapMinutes: MAX_POLL_GAP_MINUTES,
    successfulPolls: continuousPolls,
    elapsedHours: Number(elapsedHours.toFixed(3)),
    complete: continuousStartedAt !== null && elapsedHours >= OBSERVATION_HOURS,
    writeComments: config.writeComments,
    allowReopen: config.allowReopen
  };
}

async function readState(path) {
  try {
    return JSON.parse(await readFile(path, "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw new Error(`cannot read poll state: ${error.message}`);
  }
}

async function writeState(path, state) {
  await mkdir(dirname(path), { recursive: true });
  const temporary = `${path}.${process.pid}.tmp`;
  await writePrivateFile(temporary, `${JSON.stringify(state, null, 2)}\n`);
  await rename(temporary, path);
}

async function writePrivateFile(path, content) {
  const handle = await open(path, "w", 0o600);
  try {
    await handle.writeFile(content, "utf8");
  } finally {
    await handle.close();
  }
}

async function acquireLock(stateFile, startedAt) {
  await mkdir(dirname(stateFile), { recursive: true });
  const lockFile = `${stateFile}.lock`;
  let handle;
  try {
    handle = await open(lockFile, "wx", 0o600);
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
    const lock = await readLock(lockFile);
    if (lock?.pid && isProcessAlive(lock.pid)) {
      throw new Error(`another closed-Issue poll is already running with pid ${lock.pid}`);
    }
    await unlink(lockFile);
    handle = await open(lockFile, "wx", 0o600);
  }
  await handle.writeFile(`${JSON.stringify({ pid: process.pid, startedAt })}\n`, "utf8");
  await handle.close();

  return async () => {
    try {
      await unlink(lockFile);
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
  };
}

async function readLock(path) {
  try {
    return JSON.parse(await readFile(path, "utf8"));
  } catch {
    return null;
  }
}

function isProcessAlive(pid) {
  if (!Number.isSafeInteger(pid) || pid < 1) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === "EPERM";
  }
}

function toIso(value, label) {
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) throw new Error(`${label} is invalid`);
  return date.toISOString();
}

function addMinutes(timestamp, minutes) {
  return new Date(Date.parse(timestamp) + minutes * 60_000).toISOString();
}
