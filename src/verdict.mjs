const ATTEMPT_VERDICTS = new Set(["pass", "product_fail", "infra_error", "inconclusive"]);

export function aggregateAttempts(attempts, requiredFailureConfirmations) {
  if (!Array.isArray(attempts) || attempts.length === 0) {
    return "infra_error";
  }

  const counts = new Map();
  for (const attempt of attempts) {
    const verdict = ATTEMPT_VERDICTS.has(attempt.verdict) ? attempt.verdict : "infra_error";
    counts.set(verdict, (counts.get(verdict) ?? 0) + 1);
  }

  if ((counts.get("pass") ?? 0) > 0 && (counts.get("product_fail") ?? 0) > 0) {
    return "inconclusive";
  }
  if ((counts.get("pass") ?? 0) > 0) {
    return "pass";
  }
  if ((counts.get("product_fail") ?? 0) >= requiredFailureConfirmations) {
    return "product_fail";
  }
  if ((counts.get("product_fail") ?? 0) > 0 || (counts.get("inconclusive") ?? 0) > 0) {
    return "inconclusive";
  }
  return "infra_error";
}

export function observedStagingBuild(attempts) {
  const builds = new Set(
    attempts
      .map((attempt) => attempt.stagingBuild)
      .filter((value) => typeof value === "string" && value.length > 0)
      .map((value) => value.toLowerCase())
  );
  return builds.size === 1 ? [...builds][0] : null;
}

export function buildMatchesFix(observedBuild, fixSha) {
  if (!fixSha) {
    return true;
  }
  if (!observedBuild) {
    return false;
  }
  return observedBuild.startsWith(fixSha) || fixSha.startsWith(observedBuild);
}
