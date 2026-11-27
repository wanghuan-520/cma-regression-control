import { assert, ValidationError } from "./errors.mjs";

const CONTRACT_PREFIX = "<!-- cma-regression-contract:v1";
const CONTRACT_PATTERN = /<!--\s*cma-regression-contract:v1\s*([\s\S]*?)-->/g;
const SUITE_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const SHA = /^[0-9a-f]{7,40}$/i;

export function parseLatestTrustedContract(comments, policy) {
  assert(Array.isArray(comments), "comments must be an array");
  const candidates = [];

  for (const comment of comments) {
    if (!isTrustedComment(comment, policy) || typeof comment.body !== "string") {
      continue;
    }
    for (const match of comment.body.matchAll(CONTRACT_PATTERN)) {
      if (match[1].length > 4096) {
        throw new ValidationError("regression contract exceeds 4096 bytes");
      }
      const contract = validateContract(JSON.parse(match[1].trim()));
      candidates.push({
        ...contract,
        commentId: comment.id,
        author: comment.user.login,
        createdAt: comment.created_at ?? null
      });
    }
  }

  candidates.sort((left, right) => {
    const time = String(left.createdAt).localeCompare(String(right.createdAt));
    return time || Number(left.commentId) - Number(right.commentId);
  });
  return candidates.at(-1) ?? null;
}

export function containsContractMarker(body) {
  return typeof body === "string" && body.includes(CONTRACT_PREFIX);
}

function isTrustedComment(comment, policy) {
  const login = comment?.user?.login;
  if (typeof login !== "string" || !policy.associations.includes(comment.author_association)) {
    return false;
  }
  return policy.authors.length === 0 || policy.authors.includes(login.toLowerCase());
}

function validateContract(input) {
  assert(input && typeof input === "object" && !Array.isArray(input), "regression contract must be an object");
  assert(typeof input.suite === "string" && SUITE_ID.test(input.suite), "contract suite is invalid");
  assert(input.mode === "observe" || input.mode === "auto", "contract mode must be observe or auto");
  assert(input.fix_sha === undefined || (typeof input.fix_sha === "string" && SHA.test(input.fix_sha)),
    "contract fix_sha must be a 7-40 character hexadecimal commit SHA");

  return {
    suite: input.suite,
    mode: input.mode,
    fixSha: input.fix_sha?.toLowerCase() ?? null
  };
}
