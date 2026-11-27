import { assert } from "./errors.mjs";

const IDENTIFIER = /^[A-Za-z0-9._-]+$/;

export function normalizeClosedIssueEvent(input) {
  assert(input && typeof input === "object" && !Array.isArray(input), "event must be an object");
  const event = input.data && typeof input.data === "object" ? input.data : input;
  const repository = event.repository;

  assert(event.event === "issues", "event.event must be issues");
  assert(event.action === "closed", "event.action must be closed");
  assert(repository && typeof repository === "object", "event.repository is required");
  assert(Number.isSafeInteger(repository.id) && repository.id > 0, "repository.id must be a positive integer");
  assert(typeof repository.full_name === "string", "repository.full_name is required");

  const parts = repository.full_name.split("/");
  assert(parts.length === 2 && parts.every((part) => IDENTIFIER.test(part)), "repository.full_name is invalid");
  assert(Number.isSafeInteger(event.number) && event.number > 0, "event.number must be a positive integer");
  assert(typeof event.delivery_id === "string" && event.delivery_id.length > 0, "event.delivery_id is required");
  assert(event.delivery_id.length <= 256, "event.delivery_id is too long");

  return {
    deliveryId: event.delivery_id,
    event: event.event,
    action: event.action,
    repository: {
      id: repository.id,
      fullName: repository.full_name
    },
    issueNumber: event.number,
    state: typeof event.state === "string" ? event.state : null,
    htmlUrl: typeof event.html_url === "string" ? event.html_url : null,
    sender: typeof event.sender?.login === "string" ? event.sender.login : null
  };
}

export function matchesConfiguredRepository(event, repository) {
  return event.repository.id === repository.id
    && event.repository.fullName.toLowerCase() === `${repository.owner}/${repository.name}`.toLowerCase();
}
