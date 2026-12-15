import type { MatchSnapshot } from "@tower-defense/shared";
import type { GameApiLogger } from "@tower-defense/transport/game-api";
import type { PerfStats } from "./perf.js";

export const DEFAULT_DIAGNOSTICS_CAPACITY = 200;

export type DiagnosticLevel = "info" | "warn" | "error";
export type DiagnosticMode = "in-browser" | "server";

export interface DiagnosticEntry {
  ts: string;
  level: DiagnosticLevel;
  event: string;
  message?: string;
  fields?: Record<string, unknown>;
}

export interface DiagnosticPlayerSummary {
  id: string;
  ai: string | null;
}

export interface DiagnosticMatchSummary {
  seed: number;
  phase: string;
  wave: number;
  waveTick: number;
  playerCount: number;
  humanCount: number;
  botCount: number;
  players: DiagnosticPlayerSummary[];
}

export interface DiagnosticPerfSnapshot {
  snapshotCount: number;
  applyLastMs: number;
  applyAvgMs: number;
  applyMaxMs: number;
  lastSnapshotBytes: number;
  totalSnapshotBytes: number;
  fps: number;
  minFps: number | null;
}

export interface DiagnosticsExport {
  schemaVersion: 1;
  exportedAt: string;
  appVersion: string;
  mode: DiagnosticMode;
  match: DiagnosticMatchSummary | null;
  perf: DiagnosticPerfSnapshot | null;
  buffer: {
    capacity: number;
    count: number;
    dropped: number;
  };
  entries: DiagnosticEntry[];
}

export interface DiagnosticsStoreOptions {
  maxEntries?: number;
  appVersion?: string;
  mode?: DiagnosticMode;
  now?: () => Date;
  getPerf?: () => DiagnosticPerfSnapshot | null;
}

export interface ErrorEventTargetLike {
  addEventListener(type: string, listener: (event: unknown) => void): void;
  removeEventListener(type: string, listener: (event: unknown) => void): void;
}

export interface DiagnosticsStore {
  record(level: DiagnosticLevel, event: string, fields?: Record<string, unknown>, message?: string): void;
  observeSnapshot(previous: MatchSnapshot | null, next: MatchSnapshot): void;
  recordMatchStart(seed: number, players: ReadonlyArray<{ id: string; ai?: string }>): void;
  recordCommandRejected(commandType: string, reason: string): void;
  recordError(event: string, message: string, fields?: Record<string, unknown>): void;
  createHostLogger(): GameApiLogger;
  installGlobalErrorHandlers(target?: ErrorEventTargetLike): () => void;
  exportReport(): DiagnosticsExport;
  clear(): void;
}

const SENSITIVE_KEY_RE = /pass(word|wd)?|secret|token|auth(orization)?|cookie|api[-_]?key|credential|session|email|bearer/i;
const MAX_STRING_LENGTH = 500;
const MAX_DEPTH = 3;
const MAX_KEYS = 20;
const MAX_ARRAY_ITEMS = 20;

function sanitizeValue(value: unknown, depth: number, seen: Set<object>): unknown {
  if (value === null || value === undefined) {
    return null;
  }
  if (typeof value === "boolean") {
    return value;
  }
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === "string") {
    return value.length > MAX_STRING_LENGTH ? `${value.slice(0, MAX_STRING_LENGTH)}...` : value;
  }
  if (depth >= MAX_DEPTH || typeof value !== "object") {
    return String(value).slice(0, MAX_STRING_LENGTH);
  }
  if (seen.has(value)) {
    return "[circular]";
  }
  seen.add(value);
  try {
    if (Array.isArray(value)) {
      return value.slice(0, MAX_ARRAY_ITEMS).map((item) => sanitizeValue(item, depth + 1, seen));
    }
    const out: Record<string, unknown> = {};
    let count = 0;
    for (const [key, entryValue] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY_RE.test(key)) {
        continue;
      }
      if (count >= MAX_KEYS) {
        break;
      }
      out[key] = sanitizeValue(entryValue, depth + 1, seen);
      count += 1;
    }
    return out;
  } finally {
    seen.delete(value);
  }
}

export function sanitizeFields(fields: Record<string, unknown> | undefined): Record<string, unknown> | undefined {
  if (!fields) {
    return undefined;
  }
  const cleaned = sanitizeValue(fields, 0, new Set()) as Record<string, unknown>;
  return Object.keys(cleaned).length > 0 ? cleaned : undefined;
}

export function snapshotPerf(perf: PerfStats | undefined): DiagnosticPerfSnapshot | null {
  if (!perf || !perf.enabled) {
    return null;
  }
  return {
    snapshotCount: perf.snapshotCount,
    applyLastMs: Number.isFinite(perf.applyLastMs) ? perf.applyLastMs : 0,
    applyAvgMs: Number.isFinite(perf.applyAvgMs) ? perf.applyAvgMs : 0,
    applyMaxMs: Number.isFinite(perf.applyMaxMs) ? perf.applyMaxMs : 0,
    lastSnapshotBytes: perf.lastSnapshotBytes,
    totalSnapshotBytes: perf.totalSnapshotBytes,
    fps: Number.isFinite(perf.fps) ? perf.fps : 0,
    minFps: Number.isFinite(perf.minFps) ? perf.minFps : null
  };
}

function defaultAppVersion(): string {
  return typeof __APP_VERSION__ === "string" && __APP_VERSION__.length > 0 ? __APP_VERSION__ : "0.1.0";
}

function defaultMode(): DiagnosticMode {
  const env = (import.meta as { env?: Record<string, unknown> }).env;
  return env?.VITE_IN_BROWSER_SERVER === "true" ? "in-browser" : "server";
}

function defaultGetPerf(): DiagnosticPerfSnapshot | null {
  if (typeof window === "undefined") {
    return null;
  }
  return snapshotPerf(window.__perf);
}

function summarizePlayers(players: ReadonlyArray<{ id: string; ai?: string }>): {
  playerCount: number;
  humanCount: number;
  botCount: number;
  players: DiagnosticPlayerSummary[];
} {
  const mapped: DiagnosticPlayerSummary[] = players.map((player) => ({
    id: player.id,
    ai: player.ai ?? null
  }));
  const botCount = mapped.filter((player) => player.ai !== null).length;
  return {
    playerCount: mapped.length,
    humanCount: mapped.length - botCount,
    botCount,
    players: mapped
  };
}

export function createDiagnosticsStore(options: DiagnosticsStoreOptions = {}): DiagnosticsStore {
  const capacity = Math.max(1, Math.floor(options.maxEntries ?? DEFAULT_DIAGNOSTICS_CAPACITY));
  const appVersion = options.appVersion ?? defaultAppVersion();
  const mode = options.mode ?? defaultMode();
  const now = options.now ?? (() => new Date());
  const getPerf = options.getPerf ?? defaultGetPerf;

  const entries: DiagnosticEntry[] = [];
  let dropped = 0;
  let match: DiagnosticMatchSummary | null = null;

  function record(level: DiagnosticLevel, event: string, fields?: Record<string, unknown>, message?: string): void {
    const cleanFields = sanitizeFields(fields);
    const entry: DiagnosticEntry = {
      ts: now().toISOString(),
      level,
      event: event.slice(0, 100),
      ...(message ? { message: message.slice(0, MAX_STRING_LENGTH) } : {}),
      ...(cleanFields ? { fields: cleanFields } : {})
    };
    if (entries.length >= capacity) {
      entries.shift();
      dropped += 1;
    }
    entries.push(entry);
  }

  function observeSnapshot(previous: MatchSnapshot | null, next: MatchSnapshot): void {
    const summary = summarizePlayers(next.players);
    match = {
      seed: next.map.seed,
      phase: next.phase,
      wave: next.wave,
      waveTick: next.waveTick,
      ...summary
    };

    // In-browser mode already logs phase transitions via the host GameApiLogger.
    if (mode !== "server" || !previous) {
      return;
    }

    if (previous.phase !== "placement" && next.phase === "placement") {
      record("info", "wave-ended", { wave: Math.max(1, next.wave - 1), tick: previous.waveTick }, "wave ended");
    }
    if (previous.phase !== "wave" && next.phase === "wave") {
      record("info", "wave-started", { wave: next.wave, tick: next.waveTick }, "wave started");
    }
    if (previous.phase !== "ended" && next.phase === "ended") {
      record(
        "info",
        "match-ended",
        { wave: next.wave, winnerId: next.winnerId, reason: next.endReason },
        "match ended"
      );
    }
  }

  function recordMatchStart(seed: number, players: ReadonlyArray<{ id: string; ai?: string }>): void {
    if (mode !== "server") {
      return;
    }
    const summary = summarizePlayers(players);
    record("info", "match-created", { seed, players: summary.playerCount, bots: summary.botCount }, "match created");
  }

  function recordCommandRejected(commandType: string, reason: string): void {
    record("warn", "command-rejected", { commandType, reason }, "command rejected");
  }

  function recordError(event: string, message: string, fields?: Record<string, unknown>): void {
    record("error", event, fields, message);
  }

  function createHostLogger(): GameApiLogger {
    return {
      info(fields, message) {
        const event = typeof fields.event === "string" ? fields.event : "host-log";
        const rest: Record<string, unknown> = {};
        for (const [key, value] of Object.entries(fields)) {
          if (key !== "event") {
            rest[key] = value;
          }
        }
        record("info", event, rest, message);
      }
    };
  }

  function installGlobalErrorHandlers(target?: ErrorEventTargetLike): () => void {
    const hostTarget: ErrorEventTargetLike | undefined =
      target ?? (typeof window !== "undefined" ? (window as unknown as ErrorEventTargetLike) : undefined);
    if (!hostTarget) {
      return () => undefined;
    }

    const onError = (raw: unknown): void => {
      const event = raw as { message?: unknown; filename?: unknown; lineno?: unknown; colno?: unknown };
      const message = typeof event?.message === "string" && event.message.length > 0 ? event.message : "uncaught error";
      const fields: Record<string, unknown> = {};
      if (typeof event?.filename === "string" && event.filename.length > 0) {
        const pathOnly = event.filename.split(/[?#]/)[0] ?? "";
        fields.filename = pathOnly.split("/").filter(Boolean).pop() ?? pathOnly;
      }
      if (typeof event?.lineno === "number") {
        fields.lineno = event.lineno;
      }
      if (typeof event?.colno === "number") {
        fields.colno = event.colno;
      }
      record("error", "uncaught-error", fields, message);
    };

    const onRejection = (raw: unknown): void => {
      const event = raw as { reason?: unknown };
      const reason = event?.reason;
      const message =
        reason instanceof Error
          ? reason.message
          : typeof reason === "string" && reason.length > 0
            ? reason
            : "unhandled promise rejection";
      record("error", "unhandled-rejection", undefined, message);
    };

    hostTarget.addEventListener("error", onError);
    hostTarget.addEventListener("unhandledrejection", onRejection);

    return () => {
      hostTarget.removeEventListener("error", onError);
      hostTarget.removeEventListener("unhandledrejection", onRejection);
    };
  }

  function exportReport(): DiagnosticsExport {
    return {
      schemaVersion: 1,
      exportedAt: now().toISOString(),
      appVersion,
      mode,
      match: match ? { ...match, players: match.players.map((player) => ({ ...player })) } : null,
      perf: getPerf(),
      buffer: {
        capacity,
        count: entries.length,
        dropped
      },
      entries: entries.map((entry) => ({
        ...entry,
        ...(entry.fields ? { fields: { ...entry.fields } } : {})
      }))
    };
  }

  function clear(): void {
    entries.length = 0;
    dropped = 0;
    match = null;
  }

  return {
    record,
    observeSnapshot,
    recordMatchStart,
    recordCommandRejected,
    recordError,
    createHostLogger,
    installGlobalErrorHandlers,
    exportReport,
    clear
  };
}

export function diagnosticsFilename(exportedAt: string): string {
  const stamp = exportedAt.replace(/[:.]/g, "-").replace(/Z$/, "Z");
  return `tower-defense-diagnostics-${stamp}.json`;
}

export function downloadDiagnostics(report: DiagnosticsExport): void {
  const json = JSON.stringify(report, null, 2);
  const blob = new Blob([json], { type: "application/json;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = diagnosticsFilename(report.exportedAt);
  link.style.display = "none";
  document.body.append(link);
  link.click();
  link.remove();
  // Defer revoke slightly so the browser starts reading the blob URL before it is released.
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const diagnostics = createDiagnosticsStore();
