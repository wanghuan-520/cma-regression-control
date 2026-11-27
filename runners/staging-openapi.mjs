#!/usr/bin/env node
import { writeFile } from "node:fs/promises";

const resultPath = process.env.CMA_REGRESSION_RESULT_PATH;
const origin = process.env.CMA_REGRESSION_STAGING_ORIGIN;

if (!resultPath || !origin) {
  process.stderr.write("CMA_REGRESSION_RESULT_PATH and CMA_REGRESSION_STAGING_ORIGIN are required\n");
  process.exit(2);
}

let result;
try {
  const response = await fetch(`${origin}/openapi.json`, {
    headers: { accept: "application/json", "user-agent": "cma-regression-control/0.1" },
    signal: AbortSignal.timeout(15000)
  });
  const body = await response.text();
  let document = null;
  try {
    document = JSON.parse(body);
  } catch {
    // A reachable staging server with a malformed API document failed the product assertion.
  }
  const valid = response.ok
    && typeof document?.openapi === "string"
    && document?.paths
    && typeof document.paths === "object";
  result = valid
    ? {
        verdict: "pass",
        assertion: "staging_openapi_available",
        detail: `HTTP ${response.status}; OpenAPI ${document.openapi}; ${Object.keys(document.paths).length} paths`,
        stagingBuild: response.headers.get("x-cma-build-sha"),
        evidence: [`${origin}/openapi.json returned HTTP ${response.status}`]
      }
    : {
        verdict: "product_fail",
        assertion: "staging_openapi_available",
        detail: `HTTP ${response.status}; response was not a structurally valid OpenAPI document`,
        stagingBuild: response.headers.get("x-cma-build-sha"),
        evidence: [`${origin}/openapi.json did not satisfy the public OpenAPI contract`]
      };
} catch (error) {
  result = {
    verdict: "infra_error",
    assertion: "staging_openapi_request",
    detail: error.message,
    stagingBuild: null,
    evidence: []
  };
}

await writeFile(resultPath, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 });
