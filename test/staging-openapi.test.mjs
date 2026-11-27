import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { executeCase } from "../src/runner.mjs";

test("a reachable staging error page is a product assertion failure", async () => {
  const server = createServer((_request, response) => {
    response.writeHead(503, { "content-type": "text/plain" });
    response.end("temporarily unavailable");
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");

  try {
    const address = server.address();
    const result = await executeCase({
      caseDefinition: {
        id: "staging-openapi",
        runner: { command: [process.execPath, "runners/staging-openapi.mjs"], timeoutMs: 5000 }
      },
      context: {
        stagingOrigin: `http://127.0.0.1:${address.port}`,
        repository: "ChronoAIProject/cma",
        issueNumber: 1,
        fixSha: null
      },
      repositoryRoot: process.cwd(),
      defaultTimeoutMs: 5000
    });
    assert.equal(result.verdict, "product_fail");
    assert.equal(result.assertion, "staging_openapi_available");
    assert.match(result.detail, /HTTP 503/);
  } finally {
    server.close();
    await once(server, "close");
  }
});
