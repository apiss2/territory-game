import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const serverDir = path.join(root, "server");
const wrangler = path.join(serverDir, "node_modules/wrangler/bin/wrangler.js");
const START_TIMEOUT_MS = 60_000;

async function freePort() {
  const probe = net.createServer();
  await new Promise((r) => probe.listen(0, "127.0.0.1", r));
  const { port } = probe.address();
  await new Promise((r) => probe.close(r));
  return port;
}

function killTree(child) {
  if (child.exitCode !== null) return;
  if (process.platform === "win32")
    execFileSync("taskkill", ["/T", "/F", "/PID", String(child.pid)], { stdio: "ignore" });
  else process.kill(-child.pid, "SIGTERM");
}

async function waitUntilReady(url, child, log) {
  const limit = Date.now() + START_TIMEOUT_MS;
  while (Date.now() < limit && child.exitCode === null) {
    const res = await fetch(`${url}/api/me`).catch(() => null);
    if (res?.status === 401) return;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`wrangler dev が起動しません\n${log.join("")}`);
}

export async function startServer(vars = {}) {
  const port = await freePort();
  const url = `http://127.0.0.1:${port}`;
  const state = fs.mkdtempSync(path.join(os.tmpdir(), "tg-e2e-"));
  const env = { ...process.env, CI: "1", WRANGLER_SEND_METRICS: "false" };
  const options = { cwd: serverDir, env };
  execFileSync(process.execPath, [wrangler, "d1", "migrations", "apply", "DB", "--local", "--persist-to", state], {
    ...options,
    stdio: "pipe",
  });
  const varArgs = Object.entries(vars).flatMap(([k, v]) => ["--var", `${k}:${v}`]);
  const child = spawn(
    process.execPath,
    [wrangler, "dev", "--ip", "127.0.0.1", "--port", String(port), "--persist-to", state, ...varArgs],
    { ...options, stdio: ["ignore", "pipe", "pipe"], detached: process.platform !== "win32" },
  );
  const log = [];
  child.stdout.on("data", (d) => log.push(d.toString()));
  child.stderr.on("data", (d) => log.push(d.toString()));
  const stop = async () => {
    const exited = child.exitCode === null ? new Promise((r) => child.once("exit", r)) : null;
    killTree(child);
    await exited;
    fs.rmSync(state, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  };
  try {
    await waitUntilReady(url, child, log);
  } catch (e) {
    await stop();
    throw e;
  }
  return { url, log, stop };
}
