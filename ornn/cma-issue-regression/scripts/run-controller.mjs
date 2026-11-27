#!/usr/bin/env node
import { spawn } from "node:child_process";
import { resolve } from "node:path";

const root = resolve(process.env.CMA_REGRESSION_CONTROL_ROOT ?? process.cwd());
const args = [resolve(root, "src/cli.mjs"), "handle-event", ...process.argv.slice(2)];
const child = spawn(process.execPath, args, { cwd: root, stdio: "inherit", shell: false });
child.once("error", (error) => {
  process.stderr.write(`${error.message}\n`);
  process.exitCode = 1;
});
child.once("close", (code, signal) => {
  process.exitCode = code ?? (signal ? 1 : 0);
});
