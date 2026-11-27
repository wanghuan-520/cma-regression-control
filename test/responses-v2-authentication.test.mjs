import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { executeCase } from "../src/runner.mjs";

const expectedRoutes = [
  "GET /api/v2/responses/rsp_00000000000000000000000000000000",
  "GET /api/v2/responses/rsp_00000000000000000000000000000000/events",
  "GET /api/v2/responses/rsp_00000000000000000000000000000000/output",
  "POST /api/v2/responses",
  "POST /api/v2/agents/agt_00000000000000000000000000000000/responses"
];

test("passes only when all five routes return the documented authentication error", async () => {
  const seen = [];
  const server = createServer((request, response) => {
    seen.push(`${request.method} ${request.url}`);
    response.writeHead(401, { "content-type": "application/json" });
    response.end(JSON.stringify({ error: { code: "authentication_required" } }));
  });
  const { result } = await runWithServer(server);

  assert.equal(result.verdict, "pass");
  assert.equal(result.assertion, "responses_v2_anonymous_authentication_error");
  assert.deepEqual(seen, expectedRoutes);
  assert.equal(result.evidence.length, 5);
});

test("classifies an empty 401 body as a product failure", async () => {
  const server = createServer((request, response) => {
    if (request.url.endsWith("/events")) {
      response.writeHead(401);
      response.end();
      return;
    }
    response.writeHead(401, { "content-type": "application/json" });
    response.end(JSON.stringify({ error: { code: "authentication_required" } }));
  });
  const { result } = await runWithServer(server);

  assert.equal(result.verdict, "product_fail");
  assert.match(result.detail, /1 of 5/);
  assert.equal(result.evidence.some((entry) => entry.includes("missing-error-code")), true);
});

test("classifies an unreachable staging endpoint as infrastructure failure", async () => {
  const result = await executeCase({
    caseDefinition: definition(),
    context: context("http://127.0.0.1:1"),
    repositoryRoot: process.cwd(),
    defaultTimeoutMs: 5000
  });
  assert.equal(result.verdict, "infra_error");
  assert.equal(result.assertion, "responses_v2_authentication_request");
});

async function runWithServer(server) {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const address = server.address();
    const result = await executeCase({
      caseDefinition: definition(),
      context: context(`http://127.0.0.1:${address.port}`),
      repositoryRoot: process.cwd(),
      defaultTimeoutMs: 10000
    });
    return { result };
  } finally {
    server.close();
    await once(server, "close");
  }
}

function definition() {
  return {
    id: "responses-v2-authentication",
    runner: { command: [process.execPath, "runners/responses-v2-authentication.mjs"], timeoutMs: 10000 }
  };
}

function context(stagingOrigin) {
  return {
    stagingOrigin,
    repository: "ChronoAIProject/cma",
    issueNumber: 4179,
    fixSha: null
  };
}
