import test from "node:test";
import assert from "node:assert/strict";
import { normalizeClosedIssueEvent, matchesConfiguredRepository } from "../src/event.mjs";

const event = {
  delivery_id: "delivery-1",
  event: "issues",
  action: "closed",
  repository: { id: 1330597394, full_name: "ChronoAIProject/cma" },
  number: 4106,
  state: "closed"
};

test("normalizes a compact CMAEG closed issue event", () => {
  const normalized = normalizeClosedIssueEvent({ data: event });
  assert.equal(normalized.deliveryId, "delivery-1");
  assert.equal(normalized.issueNumber, 4106);
  assert.equal(normalized.repository.fullName, "ChronoAIProject/cma");
  assert.equal(matchesConfiguredRepository(normalized, {
    id: 1330597394,
    owner: "ChronoAIProject",
    name: "cma"
  }), true);
});

test("rejects non-closed and malformed repository events", () => {
  assert.throws(() => normalizeClosedIssueEvent({ ...event, action: "opened" }), /must be closed/);
  assert.throws(() => normalizeClosedIssueEvent({
    ...event,
    repository: { id: 1330597394, full_name: "ChronoAIProject/cma/extra" }
  }), /full_name is invalid/);
});
