import assert from "node:assert/strict";
import { test } from "node:test";
import type { MatchSnapshot } from "@tower-defense/shared";
import {
  createDiagnosticsStore,
  DEFAULT_DIAGNOSTICS_CAPACITY,
  diagnosticsFilename,
  sanitizeFields,
  snapshotPerf,
  type ErrorEventTargetLike
} from "./diagnostics.js";

function makeClock(startMs = Date.parse("2026-04-17T12:00:00.000Z")): () => Date {
  let tick = 0;
  return () => new Date(startMs + tick++ * 1000);
}

function makeSnapshot(overrides: Partial<MatchSnapshot> = {}): MatchSnapshot {
  return {
    phase: "placement",
    wave: 1,
    waveTick: 0,
    winnerId: null,
    endReason: null,
    map: { seed: 777 } as MatchSnapshot["map"],
    players: [
      { id: "p1", name: "Alice Secret", points: 100, readyForWave: false, kills: 0 },
      { id: "p2", name: "Bot", ai: "medium", points: 100, readyForWave: false, kills: 0 }
    ] as unknown as MatchSnapshot["players"],
    towers: [],
    creatures: [],
    events: [],
    telemetry: {} as MatchSnapshot["telemetry"],
    balanceAnalysisExports: [],
    ...overrides
  } as MatchSnapshot;
}

test("ring buffer enforces capacity and evicts oldest entries", () => {
  const store = createDiagnosticsStore({ maxEntries: 3, appVersion: "1.2.3", mode: "server", now: makeClock() });

  for (let i = 1; i <= 5; i += 1) {
    store.record("info", `event-${i}`, { seq: i });
  }

  const report = store.exportReport();
  assert.equal(report.schemaVersion, 1);
  assert.equal(report.appVersion, "1.2.3");
  assert.equal(report.mode, "server");
  assert.deepEqual(report.buffer, { capacity: 3, count: 3, dropped: 2 });
  assert.deepEqual(
    report.entries.map((entry) => entry.event),
    ["event-3", "event-4", "event-5"]
  );
  assert.equal(report.entries[0]?.fields?.seq, 3);
  assert.equal(report.entries[2]?.fields?.seq, 5);
});

test("default capacity is bounded at 200 entries", () => {
  const store = createDiagnosticsStore({ now: makeClock() });
  for (let i = 0; i < DEFAULT_DIAGNOSTICS_CAPACITY + 25; i += 1) {
    store.record("info", "tick", { i });
  }
  const report = store.exportReport();
  assert.equal(report.buffer.capacity, 200);
  assert.equal(report.buffer.count, 200);
  assert.equal(report.buffer.dropped, 25);
  assert.equal(report.entries[0]?.fields?.i, 25);
});

test("sanitizeFields strips sensitive keys, handles circular objects, and bounds values", () => {
  const circular: Record<string, unknown> = { ok: true, nested: { token: "secret-jwt", wave: 3 } };
  circular.self = circular;

  const cleaned = sanitizeFields({
    password: "p",
    authToken: "t",
    authorization: "Bearer xyz",
    cookie: "sid=1",
    api_key: "k",
    userEmail: "a@b.com",
    safe: "hello",
    badNum: Number.NaN,
    infNum: Number.POSITIVE_INFINITY,
    longText: "x".repeat(600),
    circular
  });

  assert.ok(cleaned);
  assert.equal("password" in cleaned, false);
  assert.equal("authToken" in cleaned, false);
  assert.equal("authorization" in cleaned, false);
  assert.equal("cookie" in cleaned, false);
  assert.equal("api_key" in cleaned, false);
  assert.equal("userEmail" in cleaned, false);
  assert.equal(cleaned.safe, "hello");
  assert.equal(cleaned.badNum, null);
  assert.equal(cleaned.infNum, null);
  assert.equal(typeof cleaned.longText, "string");
  assert.equal((cleaned.longText as string).length, 503);

  const nestedCircular = cleaned.circular as Record<string, unknown>;
  assert.equal(nestedCircular.self, "[circular]");
  assert.deepEqual(nestedCircular.nested, { wave: 3 });

  // Exporting must always produce clean JSON without throwing.
  assert.doesNotThrow(() => JSON.stringify(cleaned));
});

test("server mode captures match summary without player names and logs lifecycle transitions", () => {
  const store = createDiagnosticsStore({ mode: "server", now: makeClock() });
  const placement1 = makeSnapshot({ phase: "placement", wave: 1, waveTick: 0 });
  const wave1 = makeSnapshot({ phase: "wave", wave: 1, waveTick: 1 });
  const placement2 = makeSnapshot({ phase: "placement", wave: 2, waveTick: 0 });
  const ended = makeSnapshot({ phase: "ended", wave: 2, waveTick: 40, winnerId: "p1", endReason: "score-win" });

  store.recordMatchStart(777, placement1.players);
  store.observeSnapshot(null, placement1);
  store.observeSnapshot(placement1, wave1);
  store.observeSnapshot(wave1, placement2);
  store.observeSnapshot(placement2, ended);
  store.recordCommandRejected("place-tower", "not-tower-spot");
  store.recordError("command-error", "network timeout", { commandType: "ready-for-wave" });

  const report = store.exportReport();
  assert.deepEqual(report.match, {
    seed: 777,
    phase: "ended",
    wave: 2,
    waveTick: 40,
    playerCount: 2,
    humanCount: 1,
    botCount: 1,
    players: [
      { id: "p1", ai: null },
      { id: "p2", ai: "medium" }
    ]
  });
  // Display names must not appear anywhere in the exported JSON.
  assert.equal(JSON.stringify(report).includes("Alice Secret"), false);

  assert.deepEqual(
    report.entries.map((entry) => [entry.level, entry.event]),
    [
      ["info", "match-created"],
      ["info", "wave-started"],
      ["info", "wave-ended"],
      ["info", "match-ended"],
      ["warn", "command-rejected"],
      ["error", "command-error"]
    ]
  );
});

test("in-browser mode captures host logger events without duplicating snapshot transitions", () => {
  const store = createDiagnosticsStore({ mode: "in-browser", now: makeClock() });
  const hostLogger = store.createHostLogger();

  hostLogger.info({ event: "match-created", players: 2, seed: 777 }, "match created");
  hostLogger.info({ event: "wave-started", wave: 1, tick: 0 }, "wave started");

  const s1 = makeSnapshot({ phase: "placement", wave: 1, waveTick: 0 });
  const s2 = makeSnapshot({ phase: "wave", wave: 1, waveTick: 1 });
  store.recordMatchStart(777, s1.players);
  store.observeSnapshot(null, s1);
  store.observeSnapshot(s1, s2);

  const report = store.exportReport();
  assert.equal(report.mode, "in-browser");
  assert.equal(report.match?.seed, 777);
  assert.equal(report.match?.phase, "wave");
  assert.deepEqual(
    report.entries.map((entry) => entry.event),
    ["match-created", "wave-started"]
  );
  assert.deepEqual(report.entries[0]?.fields, { players: 2, seed: 777 });
});

test("installGlobalErrorHandlers records uncaught errors and rejections and unsubscribes cleanly", () => {
  const listeners = new Map<string, Set<(event: unknown) => void>>();
  const target: ErrorEventTargetLike = {
    addEventListener(type, listener) {
      let set = listeners.get(type);
      if (!set) {
        set = new Set();
        listeners.set(type, set);
      }
      set.add(listener);
    },
    removeEventListener(type, listener) {
      listeners.get(type)?.delete(listener);
    }
  };

  const store = createDiagnosticsStore({ now: makeClock() });
  const uninstall = store.installGlobalErrorHandlers(target);

  for (const listener of listeners.get("error") ?? []) {
    listener({ message: "Boom", filename: "http://localhost:4173/assets/main.js?token=123", lineno: 10, colno: 4 });
  }
  for (const listener of listeners.get("unhandledrejection") ?? []) {
    listener({ reason: new Error("Rejected promise") });
  }

  uninstall();

  for (const listener of listeners.get("error") ?? []) {
    listener({ message: "After uninstall" });
  }

  const report = store.exportReport();
  assert.equal(report.entries.length, 2);
  assert.equal(report.entries[0]?.event, "uncaught-error");
  assert.equal(report.entries[0]?.message, "Boom");
  assert.deepEqual(report.entries[0]?.fields, { filename: "main.js", lineno: 10, colno: 4 });
  assert.equal(report.entries[1]?.event, "unhandled-rejection");
  assert.equal(report.entries[1]?.message, "Rejected promise");
});

test("snapshotPerf extracts enabled perf metrics and normalizes infinite minFps", () => {
  assert.equal(snapshotPerf(undefined), null);
  assert.equal(
    snapshotPerf({
      enabled: false,
      snapshotCount: 1,
      applyLastMs: 1,
      applyAvgMs: 1,
      applyMaxMs: 1,
      lastSnapshotBytes: 100,
      totalSnapshotBytes: 100,
      fps: 60,
      minFps: 60,
      reset: () => undefined
    }),
    null
  );

  const snap = snapshotPerf({
    enabled: true,
    snapshotCount: 5,
    applyLastMs: 2.5,
    applyAvgMs: 2.1,
    applyMaxMs: 4.0,
    lastSnapshotBytes: 512,
    totalSnapshotBytes: 2560,
    fps: 60,
    minFps: Number.POSITIVE_INFINITY,
    reset: () => undefined
  });

  assert.deepEqual(snap, {
    snapshotCount: 5,
    applyLastMs: 2.5,
    applyAvgMs: 2.1,
    applyMaxMs: 4.0,
    lastSnapshotBytes: 512,
    totalSnapshotBytes: 2560,
    fps: 60,
    minFps: null
  });
});

test("diagnosticsFilename produces a clean filename from ISO timestamp", () => {
  assert.equal(
    diagnosticsFilename("2026-04-17T12:34:56.789Z"),
    "tower-defense-diagnostics-2026-04-17T12-34-56-789Z.json"
  );
});
