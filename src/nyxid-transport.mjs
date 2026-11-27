import { spawn } from "node:child_process";

export class NyxidTransport {
  constructor({ serviceSlug, executable = "nyxid", timeoutMs = 30000 }) {
    this.serviceSlug = serviceSlug;
    this.executable = executable;
    this.timeoutMs = timeoutMs;
  }

  async request(path, { method = "GET", body = undefined } = {}) {
    const args = ["proxy", "request", this.serviceSlug, path, "-m", method, "--output", "json"];
    if (body !== undefined) {
      args.push("-d", JSON.stringify(body));
    }
    const result = await run(this.executable, args, this.timeoutMs);
    if (result.exitCode !== 0) {
      throw new Error(`NyxID request failed (${result.exitCode}): ${result.stderr || result.stdout}`.slice(0, 4000));
    }
    try {
      return result.stdout.trim() === "" ? null : JSON.parse(result.stdout);
    } catch (error) {
      throw new Error(`NyxID returned invalid JSON: ${error.message}`);
    }
  }
}

function run(executable, args, timeoutMs) {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(executable, args, { shell: false, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    let settled = false;

    const rejectOnce = (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(error);
    };
    const resolveOnce = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolvePromise(result);
    };
    const timer = setTimeout(() => {
      child.kill("SIGTERM");
      setTimeout(() => child.kill("SIGKILL"), 1000).unref();
      rejectOnce(new Error(`NyxID request timed out after ${timeoutMs} ms`));
    }, timeoutMs);
    child.stdout.on("data", (chunk) => { stdout = `${stdout}${chunk}`.slice(-2_000_000); });
    child.stderr.on("data", (chunk) => { stderr = `${stderr}${chunk}`.slice(-100_000); });
    child.once("error", rejectOnce);
    child.once("close", (exitCode) => {
      resolveOnce({ exitCode, stdout, stderr });
    });
  });
}
