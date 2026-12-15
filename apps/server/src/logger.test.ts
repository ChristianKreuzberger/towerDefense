import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Writable } from "node:stream";
import test from "node:test";

import { createLogger, DEFAULT_LOG_LEVEL, resolveLogLevel, VALID_LOG_LEVELS } from "./logger.js";

function memoryStream(): { stream: Writable; lines: () => Record<string, unknown>[] } {
  const chunks: string[] = [];
  const stream = new Writable({
    write(chunk, _encoding, callback) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk.toString("utf8") : String(chunk));
      callback();
    }
  });
  return {
    stream,
    lines: () =>
      chunks
        .join("")
        .split("\n")
        .filter((line) => line.trim().length > 0)
        .map((line) => JSON.parse(line) as Record<string, unknown>)
  };
}

test("resolveLogLevel validates pino levels and falls back to info", () => {
  for (const level of VALID_LOG_LEVELS) {
    assert.equal(resolveLogLevel(level), level);
    assert.equal(resolveLogLevel(`  ${level.toUpperCase()}  `), level);
  }
  assert.equal(resolveLogLevel(undefined), DEFAULT_LOG_LEVEL);
  assert.equal(resolveLogLevel(""), DEFAULT_LOG_LEVEL);
  assert.equal(resolveLogLevel("verbose"), DEFAULT_LOG_LEVEL);
});

test("createLogger honors LOG_LEVEL filtering", () => {
  const warnOut = memoryStream();
  const warnLogger = createLogger({ env: { LOG_LEVEL: "warn" }, stdout: warnOut.stream });
  warnLogger.info({ event: "ignored" }, "info skipped");
  warnLogger.warn({ event: "kept" }, "warn kept");
  warnLogger.error({ event: "kept-err" }, "error kept");

  const warnLines = warnOut.lines();
  assert.equal(warnLines.length, 2);
  assert.equal(warnLines[0]?.event, "kept");
  assert.equal(warnLines[1]?.event, "kept-err");

  const silentOut = memoryStream();
  const silentLogger = createLogger({ env: { LOG_LEVEL: "silent" }, stdout: silentOut.stream });
  silentLogger.fatal({ event: "none" }, "suppressed");
  assert.equal(silentOut.lines().length, 0);

  const fallbackOut = memoryStream();
  const fallbackLogger = createLogger({ env: { LOG_LEVEL: "not-a-level" }, stdout: fallbackOut.stream });
  fallbackLogger.debug({ event: "skip" }, "debug skipped at default info");
  fallbackLogger.info({ event: "pass" }, "info passes");
  assert.equal(fallbackOut.lines().length, 1);
  assert.equal(fallbackOut.lines()[0]?.event, "pass");
});

test("createLogger appends JSON lines to LOG_FILE alongside stdout", async () => {
  const dir = await mkdtemp(join(tmpdir(), "td-logger-"));
  const logFile = join(dir, "nested", "server.log");
  try {
    const out1 = memoryStream();
    const logger1 = createLogger({ env: { LOG_LEVEL: "info", LOG_FILE: logFile }, stdout: out1.stream });
    logger1.info({ event: "match-created", seed: 777 }, "match created");

    const out2 = memoryStream();
    const logger2 = createLogger({ env: { LOG_LEVEL: "warn", LOG_FILE: logFile }, stdout: out2.stream });
    logger2.info({ event: "filtered-out" }, "not written");
    logger2.warn({ event: "port-in-use", port: 4173 }, "port in use");

    assert.equal(out1.lines().length, 1);
    assert.equal(out2.lines().length, 1);

    const fileContent = await readFile(logFile, "utf8");
    const fileLines = fileContent
      .split("\n")
      .filter((line) => line.trim().length > 0)
      .map((line) => JSON.parse(line) as Record<string, unknown>);

    assert.equal(fileLines.length, 2);
    assert.equal(fileLines[0]?.event, "match-created");
    assert.equal(fileLines[0]?.seed, 777);
    assert.equal(fileLines[1]?.event, "port-in-use");
    assert.equal(fileLines[1]?.port, 4173);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
