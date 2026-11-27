#!/usr/bin/env node
import { writeFile } from "node:fs/promises";

const resultPath = process.env.CMA_REGRESSION_RESULT_PATH;
const origin = process.env.CMA_REGRESSION_STAGING_ORIGIN;

if (!resultPath || !origin) {
  process.stderr.write("CMA_REGRESSION_RESULT_PATH and CMA_REGRESSION_STAGING_ORIGIN are required\n");
  process.exit(2);
}

const syntheticResponseId = "rsp_00000000000000000000000000000000";
const syntheticAgentId = "agt_00000000000000000000000000000000";
const checks = [
  { method: "GET", path: `/api/v2/responses/${syntheticResponseId}` },
  { method: "GET", path: `/api/v2/responses/${syntheticResponseId}/events` },
  { method: "GET", path: `/api/v2/responses/${syntheticResponseId}/output` },
  { method: "POST", path: "/api/v2/responses", body: {} },
  { method: "POST", path: `/api/v2/agents/${syntheticAgentId}/responses`, body: {} }
];

let result;
try {
  const observations = [];
  for (const check of checks) {
    observations.push(await observe(check));
  }

  const failures = observations.filter((observation) => !observation.passed);
  const builds = new Set(observations.map((observation) => observation.stagingBuild).filter(Boolean));
  if (builds.size > 1) {
    result = {
      verdict: "inconclusive",
      assertion: "responses_v2_authentication_stable_build",
      detail: "staging build identity changed while the five anonymous routes were checked",
      stagingBuild: null,
      evidence: observations.map(renderEvidence)
    };
  } else if (failures.length > 0) {
    result = {
      verdict: "product_fail",
      assertion: "responses_v2_anonymous_authentication_error",
      detail: `${failures.length} of ${observations.length} Responses v2 routes did not return the documented authentication_required JSON error`,
      stagingBuild: [...builds][0] ?? null,
      evidence: observations.map(renderEvidence)
    };
  } else {
    result = {
      verdict: "pass",
      assertion: "responses_v2_anonymous_authentication_error",
      detail: `All ${observations.length} anonymous Responses v2 routes returned HTTP 401 with error.code=authentication_required`,
      stagingBuild: [...builds][0] ?? null,
      evidence: observations.map(renderEvidence)
    };
  }
} catch (error) {
  result = {
    verdict: "infra_error",
    assertion: "responses_v2_authentication_request",
    detail: error.message,
    stagingBuild: null,
    evidence: []
  };
}

await writeFile(resultPath, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 });

async function observe(check) {
  const response = await fetch(new URL(check.path, origin), {
    method: check.method,
    headers: {
      accept: "application/json",
      ...(check.body === undefined ? {} : { "content-type": "application/json" }),
      "user-agent": "cma-regression-control/0.1"
    },
    body: check.body === undefined ? undefined : JSON.stringify(check.body),
    redirect: "manual",
    signal: AbortSignal.timeout(15000)
  });
  const contentType = response.headers.get("content-type") ?? "";
  const body = await response.text();
  let parsed = null;
  try {
    parsed = JSON.parse(body);
  } catch {
    // A non-JSON authentication response is a product assertion failure.
  }
  const errorCode = parsed?.error?.code ?? null;
  return {
    ...check,
    status: response.status,
    contentType,
    errorCode,
    stagingBuild: response.headers.get("x-cma-build-sha"),
    passed: response.status === 401
      && contentType.toLowerCase().includes("json")
      && errorCode === "authentication_required"
  };
}

function renderEvidence(observation) {
  const type = observation.contentType.split(";", 1)[0] || "missing-content-type";
  const code = observation.errorCode ?? "missing-error-code";
  return `${observation.method} ${observation.path} -> HTTP ${observation.status}; ${type}; error.code=${code}`;
}
