import test from "node:test";
import assert from "node:assert/strict";
import { GitHubClient } from "../src/github-client.mjs";

test("lists closed Issues updated since the polling cursor", async () => {
  const requests = [];
  const transport = {
    async request(path) {
      requests.push(path);
      return [];
    }
  };
  const github = new GitHubClient({
    transport,
    owner: "ChronoAIProject",
    repo: "cma"
  });

  await github.listClosedIssuesUpdatedSince("2026-11-28T00:00:00.000Z");

  assert.equal(requests.length, 1);
  const request = new URL(requests[0], "https://api.github.test");
  assert.equal(request.pathname, "/repos/ChronoAIProject/cma/issues");
  assert.equal(request.searchParams.get("state"), "closed");
  assert.equal(request.searchParams.get("sort"), "updated");
  assert.equal(request.searchParams.get("direction"), "asc");
  assert.equal(request.searchParams.get("since"), "2026-11-28T00:00:00.000Z");
  assert.equal(request.searchParams.get("per_page"), "100");
  assert.equal(request.searchParams.get("page"), "1");
});
