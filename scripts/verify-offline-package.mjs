#!/usr/bin/env node
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import console from "node:console";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import process from "node:process";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(SCRIPT_DIR, "..");
const DEFAULT_VERIFY_PORT = 4189;

function parseArgs(argv) {
  const options = { archive: null, port: null };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--archive") {
      options.archive = argv[i + 1] ?? null;
      i += 1;
    } else if (arg.startsWith("--archive=")) {
      options.archive = arg.slice("--archive=".length);
    } else if (arg === "--port") {
      options.port = Number(argv[i + 1]);
      i += 1;
    } else if (arg.startsWith("--port=")) {
      options.port = Number(arg.slice("--port=".length));
    } else if (arg === "--help" || arg === "-h") {
      console.log(
        "Usage: node scripts/verify-offline-package.mjs [--archive <path.tar.gz>] [--port <port>]"
      );
      process.exit(0);
    } else if (!arg.startsWith("-") && !options.archive) {
      options.archive = arg;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  return options;
}

function walkFiles(dir) {
  const entries = readdirSync(dir, { withFileTypes: true });
  const results = [];
  for (const entry of entries) {
    const fullPath = join(dir, entry.name);
    results.push({ path: fullPath, name: entry.name, isDirectory: entry.isDirectory() });
    if (entry.isDirectory()) {
      results.push(...walkFiles(fullPath));
    }
  }
  return results;
}

function verifyBundleContents(bundleDir) {
  const runDocPath = join(bundleDir, "RUN.md");
  assert.ok(existsSync(runDocPath), "RUN.md must exist in the bundle");
  const runDoc = readFileSync(runDocPath, "utf8");
  assert.ok(!/\bnpm\s+ci\b/i.test(runDoc), "RUN.md must not instruct users to run `npm ci`");

  const pkgPath = join(bundleDir, "package.json");
  assert.ok(existsSync(pkgPath), "package.json must exist in the bundle");
  const pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
  assert.equal(pkg.scripts?.start, "node apps/server/dist/index.js", "package.json must define start script");

  assert.ok(
    existsSync(join(bundleDir, "apps/client/dist/index.html")),
    "apps/client/dist/index.html must exist"
  );
  assert.ok(
    existsSync(join(bundleDir, "apps/client/dist/assets")),
    "apps/client/dist/assets must exist"
  );
  assert.ok(
    !existsSync(join(bundleDir, "node_modules/phaser")),
    "client-only phaser dependency must not be bundled in server node_modules"
  );

  // Verify no leaked declarations, tests, buildinfo, fixtures, or artifacts under apps/ or packages/.
  const forbidden = [];
  for (const topDir of ["apps", "packages"]) {
    const fullTop = join(bundleDir, topDir);
    if (!existsSync(fullTop)) {
      continue;
    }
    for (const entry of walkFiles(fullTop)) {
      const name = entry.name;
      if (
        name === "__fixtures__" ||
        name === "artifacts" ||
        name === ".tsbuildinfo" ||
        name.endsWith(".tsbuildinfo") ||
        name.endsWith(".d.ts") ||
        name.endsWith(".d.ts.map") ||
        name.endsWith(".test.js")
      ) {
        forbidden.push(relative(bundleDir, entry.path));
      }
    }
  }
  assert.deepEqual(forbidden, [], `Unexpected files in bundle: ${forbidden.join(", ")}`);

  // Verify apps/client/dist only contains Vite output (index.html + assets/).
  const clientDistEntries = readdirSync(join(bundleDir, "apps/client/dist")).sort();
  assert.deepEqual(
    clientDistEntries,
    ["assets", "index.html"],
    `apps/client/dist should only contain Vite output, got: ${clientDistEntries.join(", ")}`
  );
}

async function waitForHealth(baseUrl, child, logs) {
  const maxAttempts = 150;
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    if (child.exitCode !== null) {
      throw new Error(
        `Packaged server exited early with code ${child.exitCode}.\n${logs.join("")}`
      );
    }

    try {
      const response = await globalThis.fetch(`${baseUrl}/health`);
      if (response.ok) {
        return response;
      }
    } catch {
      // Server still starting.
    }

    await sleep(100);
  }

  throw new Error(`Packaged server did not respond on ${baseUrl}/health in time.\n${logs.join("")}`);
}

async function stopServer(child) {
  if (child.exitCode !== null) {
    return;
  }

  const exited = new Promise((resolveExit) => {
    child.once("exit", () => resolveExit());
  });

  child.kill("SIGTERM");
  await Promise.race([exited, sleep(5000)]);

  if (child.exitCode === null) {
    child.kill("SIGKILL");
    await exited;
  }
}

async function main() {
  const rootPkg = JSON.parse(readFileSync(join(REPO_ROOT, "package.json"), "utf8"));
  const options = parseArgs(process.argv.slice(2));
  const archivePath = resolve(
    REPO_ROOT,
    options.archive || `dist/release/tower-defense-${rootPkg.version}.tar.gz`
  );
  const envPort = Number(process.env.PORT ?? "");
  const port =
    Number.isInteger(options.port) && options.port > 0
      ? options.port
      : Number.isInteger(envPort) && envPort > 0
        ? envPort
        : DEFAULT_VERIFY_PORT;

  assert.ok(existsSync(archivePath), `Archive not found: ${archivePath}`);

  const extractDir = mkdtempSync(join(tmpdir(), "tower-defense-verify-"));
  let child = null;

  try {
    const extract = spawnSync("tar", ["-xzf", archivePath, "-C", extractDir], {
      stdio: "inherit"
    });
    if (extract.error) {
      throw extract.error;
    }
    if (extract.status !== 0) {
      throw new Error(`tar extraction failed with code ${extract.status}`);
    }

    const topEntries = readdirSync(extractDir);
    assert.equal(
      topEntries.length,
      1,
      `Expected a single top-level directory in archive, found: ${topEntries.join(", ")}`
    );
    const bundleDir = join(extractDir, topEntries[0]);

    verifyBundleContents(bundleDir);

    const logs = [];
    child = spawn(process.execPath, ["apps/server/dist/index.js"], {
      cwd: bundleDir,
      env: { ...process.env, PORT: String(port), PORT_MAX: String(port) },
      stdio: ["ignore", "pipe", "pipe"]
    });
    child.stdout.on("data", (chunk) => logs.push(chunk.toString("utf8")));
    child.stderr.on("data", (chunk) => logs.push(chunk.toString("utf8")));

    const baseUrl = `http://127.0.0.1:${port}`;

    // 1. Verify /health
    const healthResponse = await waitForHealth(baseUrl, child, logs);
    assert.equal(healthResponse.status, 200);
    const healthJson = await healthResponse.json();
    assert.equal(healthJson.ok, true, "GET /health must return { ok: true }");
    assert.equal(healthJson.runningMatch, false, "GET /health should report no match before start");

    // 2. Verify / returns client HTML and referenced Vite asset loads
    const indexResponse = await globalThis.fetch(`${baseUrl}/`);
    assert.equal(indexResponse.status, 200);
    const contentType = indexResponse.headers.get("content-type") ?? "";
    assert.match(contentType, /text\/html/i, `GET / must return text/html, got ${contentType}`);
    const html = await indexResponse.text();
    assert.match(html, /<!doctype html|<html/i, "GET / must return HTML document");
    assert.ok(!html.includes("Client build not found"), "GET / must serve built client, not fallback text");

    const assetMatch = html.match(/["'](\/assets\/[^"']+)["']/);
    assert.ok(assetMatch, "index.html must reference a built /assets/ file");
    const assetResponse = await globalThis.fetch(`${baseUrl}${assetMatch[1]}`);
    assert.equal(assetResponse.status, 200, `Expected 200 for ${assetMatch[1]}`);

    // 3. Verify basic API flow (/api/start and /api/snapshot)
    const startResponse = await globalThis.fetch(`${baseUrl}/api/start`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        seed: 42,
        players: [{ id: "p1", name: "Alpha" }]
      })
    });
    assert.equal(startResponse.status, 200, "POST /api/start must return 200");
    const startJson = await startResponse.json();
    assert.equal(startJson.ok, true);
    assert.equal(startJson.snapshot?.phase, "placement");
    assert.equal(startJson.snapshot?.players?.length, 1);

    const snapshotResponse = await globalThis.fetch(`${baseUrl}/api/snapshot`);
    assert.equal(snapshotResponse.status, 200, "GET /api/snapshot must return 200");
    const snapshotJson = await snapshotResponse.json();
    assert.equal(snapshotJson.ok, true);
    assert.equal(snapshotJson.snapshot?.phase, "placement");

    console.log(
      `Verified offline bundle ${archivePath}: contents clean, /, ${assetMatch[1]}, /health, /api/start, and /api/snapshot all responded 200 OK on port ${port}.`
    );
  } finally {
    if (child) {
      await stopServer(child);
    }
    rmSync(extractDir, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
