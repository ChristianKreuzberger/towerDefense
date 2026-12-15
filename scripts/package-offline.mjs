#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import console from "node:console";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(SCRIPT_DIR, "..");

const RUNTIME_WORKSPACES = [
  "apps/server",
  "packages/shared",
  "packages/simulation",
  "packages/transport"
];

function parseArgs(argv) {
  const options = { name: null, outDir: null };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--name") {
      options.name = argv[i + 1] ?? null;
      i += 1;
    } else if (arg.startsWith("--name=")) {
      options.name = arg.slice("--name=".length);
    } else if (arg === "--out-dir") {
      options.outDir = argv[i + 1] ?? null;
      i += 1;
    } else if (arg.startsWith("--out-dir=")) {
      options.outDir = arg.slice("--out-dir=".length);
    } else if (arg === "--help" || arg === "-h") {
      console.log(
        "Usage: node scripts/package-offline.mjs [--name <bundle-name>] [--out-dir <directory>]"
      );
      process.exit(0);
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  return options;
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    stdio: "inherit",
    ...options
  });

  if (result.error) {
    throw result.error;
  }
  if (result.status !== 0) {
    throw new Error(`Command failed (${result.status}): ${command} ${args.join(" ")}`);
  }
}

function shouldCopyRuntimeDistEntry(sourcePath) {
  const name = basename(sourcePath);
  if (name === "__fixtures__" || name === "artifacts") {
    return false;
  }
  if (
    name === ".tsbuildinfo" ||
    name.endsWith(".tsbuildinfo") ||
    name.endsWith(".d.ts") ||
    name.endsWith(".d.ts.map") ||
    name.endsWith(".test.js")
  ) {
    return false;
  }
  return true;
}

function formatBytes(bytes) {
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KiB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(2)} MiB`;
}

function buildRunDoc(bundleName) {
  return `# Tower Defense offline bundle (${bundleName})

This archive is self-contained and includes the prebuilt client, server, and
production Node.js runtime dependencies. No internet access or \`npm install\`
step is required.

## Prerequisites

- Node.js 22 or newer

## Run locally

1. Unpack the archive and enter the extracted directory:
   \`\`\`sh
   tar -xzf ${bundleName}.tar.gz
   cd ${bundleName}
   \`\`\`
2. Start the local game server (either command works):
   \`\`\`sh
   node apps/server/dist/index.js
   \`\`\`
   or:
   \`\`\`sh
   npm start
   \`\`\`
   To choose a specific port, set \`PORT\` (default: \`4173\`):
   \`\`\`sh
   PORT=4173 node apps/server/dist/index.js
   \`\`\`
3. Open http://localhost:4173 in your browser.
`;
}

function main() {
  const rootPkg = JSON.parse(readFileSync(join(REPO_ROOT, "package.json"), "utf8"));
  const options = parseArgs(process.argv.slice(2));
  const bundleName = options.name || process.env.BUNDLE_NAME || `tower-defense-${rootPkg.version}`;
  const outDir = resolve(REPO_ROOT, options.outDir || "dist/release");
  const archivePath = join(outDir, `${bundleName}.tar.gz`);

  if (!bundleName || bundleName.includes("/") || bundleName.includes("\\") || bundleName.includes("..")) {
    throw new Error(`Invalid bundle name: ${bundleName}`);
  }

  // 1. Build workspace libraries and server.
  run(
    "npm",
    [
      "run",
      "build",
      "-w",
      "@tower-defense/shared",
      "-w",
      "@tower-defense/simulation",
      "-w",
      "@tower-defense/transport",
      "-w",
      "@tower-defense/server"
    ],
    { cwd: REPO_ROOT }
  );

  const stageRoot = mkdtempSync(join(tmpdir(), "tower-defense-package-"));
  const bundleDir = join(stageRoot, bundleName);

  try {
    mkdirSync(bundleDir, { recursive: true });

    // 2. Build the client cleanly via Vite directly into the staged directory
    //    so tsc -b declaration and test files never leak into apps/client/dist.
    const stagedClientDist = join(bundleDir, "apps/client/dist");
    const viteEnv = { ...process.env };
    delete viteEnv.VITE_IN_BROWSER_SERVER;
    viteEnv.VITE_BASE_PATH = "/";

    run(
      "npx",
      ["vite", "build", "--outDir", stagedClientDist, "--emptyOutDir"],
      { cwd: join(REPO_ROOT, "apps/client"), env: viteEnv }
    );

    // 3. Copy runtime dist files and package.json for server and library workspaces.
    for (const relDir of RUNTIME_WORKSPACES) {
      const srcDist = join(REPO_ROOT, relDir, "dist");
      const dstDist = join(bundleDir, relDir, "dist");
      mkdirSync(dstDist, { recursive: true });
      cpSync(srcDist, dstDist, {
        recursive: true,
        filter: shouldCopyRuntimeDistEntry
      });
      cpSync(join(REPO_ROOT, relDir, "package.json"), join(bundleDir, relDir, "package.json"));
    }

    // 4. Install only server production dependencies (omits devDeps and client-only phaser).
    cpSync(join(REPO_ROOT, "package.json"), join(bundleDir, "package.json"));
    cpSync(join(REPO_ROOT, "package-lock.json"), join(bundleDir, "package-lock.json"));
    mkdirSync(join(bundleDir, "apps/client"), { recursive: true });
    cpSync(join(REPO_ROOT, "apps/client/package.json"), join(bundleDir, "apps/client/package.json"));

    run(
      "npm",
      [
        "ci",
        "--omit=dev",
        "--ignore-scripts",
        "--prefer-offline",
        "--workspace=@tower-defense/server"
      ],
      { cwd: bundleDir }
    );

    // 5. Replace install-time manifests with a clean runtime package.json and RUN.md.
    rmSync(join(bundleDir, "package-lock.json"), { force: true });
    rmSync(join(bundleDir, "apps/client/package.json"), { force: true });

    const runtimePackageJson = {
      name: rootPkg.name,
      version: rootPkg.version,
      private: true,
      license: rootPkg.license ?? "MIT",
      engines: {
        node: ">=22"
      },
      scripts: {
        start: "node apps/server/dist/index.js"
      }
    };
    writeFileSync(
      join(bundleDir, "package.json"),
      `${JSON.stringify(runtimePackageJson, null, 2)}\n`,
      "utf8"
    );
    writeFileSync(join(bundleDir, "RUN.md"), buildRunDoc(bundleName), "utf8");

    // 6. Create the release tarball.
    mkdirSync(outDir, { recursive: true });
    rmSync(archivePath, { force: true });
    run("tar", ["-czf", archivePath, "-C", stageRoot, bundleName]);

    const size = statSync(archivePath).size;
    console.log(`Created offline bundle: ${archivePath} (${formatBytes(size)})`);
  } finally {
    rmSync(stageRoot, { recursive: true, force: true });
  }
}

main();
