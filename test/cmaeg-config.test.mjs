import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);

test("renders a private CMAEG channel fixed to CMA closed issues", async () => {
  const directory = await mkdtemp(resolve(tmpdir(), "cmaeg-config-test-"));
  const output = resolve(directory, "channel.json");
  try {
    await run(process.execPath, ["scripts/render-cmaeg-channel.mjs", "--output", output], {
      cwd: process.cwd(),
      env: {
        ...process.env,
        CMAEG_OWNER_ID: "org-fixture",
        CMAEG_APP_REF: "gha_fixture",
        CMAEG_INSTALLATION_ID: "178446930",
        CMA_AGENT_ID: "agt_fixture",
        CMA_AGENT_KEY: "fixture-secret",
        CMA_REGRESSION_CONTROL_ROOT: "/workspace/cma-regression-control",
        CMA_MODEL_SERVICE: "fixture-model-service",
        CMA_MODEL: "fixture-model"
      }
    });

    const request = JSON.parse(await readFile(output, "utf8"));
    assert.deepEqual(request.sources[0].events, ["issues"]);
    assert.deepEqual(request.sources[0].actions, ["closed"]);
    assert.deepEqual(request.sources[0].repository_ids, [1330597394]);
    assert.equal(request.provider.target.type, "existing_agent");
    assert.equal(request.profile.context.skills[0].id, "cma-issue-regression");
    assert.equal(request.profile.context.skills[0].version, "1.1");
    assert.equal((await stat(output)).mode & 0o777, 0o600);

    await assert.rejects(
      run(process.execPath, ["scripts/render-cmaeg-channel.mjs", "--output", output], {
        cwd: process.cwd(),
        env: {
          ...process.env,
          CMAEG_OWNER_ID: "org-fixture",
          CMAEG_APP_REF: "gha_fixture",
          CMAEG_INSTALLATION_ID: "178446930",
          CMA_AGENT_ID: "agt_fixture",
          CMA_AGENT_KEY: "fixture-secret",
          CMA_REGRESSION_CONTROL_ROOT: "/workspace/cma-regression-control",
          CMA_MODEL_SERVICE: "fixture-model-service",
          CMA_MODEL: "fixture-model"
        }
      }),
      /EEXIST/
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
