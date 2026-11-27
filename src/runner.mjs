import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { isAbsolute, resolve } from "node:path";

const ALLOWED_VERDICTS = new Set(["pass", "product_fail", "infra_error", "inconclusive"]);

export async function executeCase({ caseDefinition, context, repositoryRoot, defaultTimeoutMs }) {
  const attemptDirectory = await mkdtemp(resolve(tmpdir(), "cma-regression-attempt-"));
  const resultPath = resolve(attemptDirectory, "result.json");
  const timeoutMs = caseDefinition.runner.timeoutMs ?? defaultTimeoutMs;
  const command = caseDefinition.runner.command;
  const executable = command[0];
  const args = command.slice(1);

  try {
    const processResult = await spawnWithTimeout(executable, args, {
      cwd: repositoryRoot,
      timeoutMs,
      env: {
        ...process.env,
        CMA_REGRESSION_RESULT_PATH: resultPath,
        CMA_REGRESSION_STAGING_ORIGIN: context.stagingOrigin,
        CMA_REGRESSION_REPOSITORY: context.repository,
        CMA_REGRESSION_ISSUE_NUMBER: String(context.issueNumber),
        CMA_REGRESSION_SUITE: caseDefinition.id,
        CMA_REGRESSION_FIX_SHA: context.fixSha ?? ""
      }
    });

    if (processResult.timedOut) {
      return infrastructureFailure("runner_timeout", `runner exceeded ${timeoutMs} ms`, processResult);
    }
    if (processResult.error) {
      return infrastructureFailure("runner_spawn_failed", processResult.error.message, processResult);
    }
    if (processResult.exitCode !== 0 || processResult.signal !== null) {
      return infrastructureFailure(
        "runner_nonzero_exit",
        `runner exited with code ${processResult.exitCode ?? "null"} and signal ${processResult.signal ?? "none"}`,
        processResult
      );
    }

    let parsed;
    try {
      parsed = JSON.parse(await readFile(resultPath, "utf8"));
    } catch (error) {
      return infrastructureFailure("runner_result_missing", error.message, processResult);
    }

    return validateAttemptResult(parsed, processResult);
  } finally {
    await rm(attemptDirectory, { recursive: true, force: true });
  }
}

function spawnWithTimeout(executable, args, { cwd, timeoutMs, env }) {
  return new Promise((resolvePromise) => {
    const child = spawn(executable, args, {
      cwd: isAbsolute(cwd) ? cwd : resolve(cwd),
      env,
      shell: false,
      stdio: ["ignore", "pipe", "pipe"]
    });
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    let settled = false;

    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGTERM");
      setTimeout(() => child.kill("SIGKILL"), 1000).unref();
    }, timeoutMs);

    child.stdout.on("data", (chunk) => {
      stdout = appendBounded(stdout, chunk.toString());
    });
    child.stderr.on("data", (chunk) => {
      stderr = appendBounded(stderr, chunk.toString());
    });
    child.once("error", (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolvePromise({ exitCode: null, signal: null, timedOut, stdout, stderr, error });
    });
    child.once("close", (exitCode, signal) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolvePromise({ exitCode, signal, timedOut, stdout, stderr, error: null });
    });
  });
}

function validateAttemptResult(input, processResult) {
  if (!input || typeof input !== "object" || !ALLOWED_VERDICTS.has(input.verdict)) {
    return infrastructureFailure("runner_result_invalid", "runner result has an invalid verdict", processResult);
  }
  const evidence = Array.isArray(input.evidence)
    ? input.evidence.filter((value) => typeof value === "string").slice(0, 20)
    : [];
  return {
    verdict: input.verdict,
    assertion: typeof input.assertion === "string" ? input.assertion.slice(0, 500) : null,
    detail: typeof input.detail === "string" ? input.detail.slice(0, 2000) : null,
    stagingBuild: typeof input.stagingBuild === "string" ? input.stagingBuild.slice(0, 64) : null,
    evidence,
    runner: summarizeProcess(processResult)
  };
}

function infrastructureFailure(assertion, detail, processResult) {
  return {
    verdict: "infra_error",
    assertion,
    detail: String(detail).slice(0, 2000),
    stagingBuild: null,
    evidence: [],
    runner: summarizeProcess(processResult)
  };
}

function summarizeProcess(result) {
  return {
    exitCode: result.exitCode,
    signal: result.signal,
    timedOut: result.timedOut,
    stdout: result.stdout.slice(0, 4000),
    stderr: result.stderr.slice(0, 4000)
  };
}

function appendBounded(current, next) {
  return `${current}${next}`.slice(-16000);
}
