import pino, { type DestinationStream, type Logger } from "pino";

export const VALID_LOG_LEVELS = ["fatal", "error", "warn", "info", "debug", "trace", "silent"] as const;
export type LogLevel = (typeof VALID_LOG_LEVELS)[number];
export const DEFAULT_LOG_LEVEL: LogLevel = "info";

export function resolveLogLevel(raw: string | undefined): LogLevel {
  if (!raw) {
    return DEFAULT_LOG_LEVEL;
  }
  const normalized = raw.trim().toLowerCase();
  if ((VALID_LOG_LEVELS as readonly string[]).includes(normalized)) {
    return normalized as LogLevel;
  }
  return DEFAULT_LOG_LEVEL;
}

export interface CreateLoggerOptions {
  env?: Record<string, string | undefined>;
  stdout?: DestinationStream;
}

export function createLogger(options: CreateLoggerOptions = {}): Logger {
  const env = options.env ?? process.env;
  const level = resolveLogLevel(env.LOG_LEVEL);
  const stdout = options.stdout ?? process.stdout;
  const logFile = env.LOG_FILE?.trim();

  if (!logFile) {
    return pino({ base: null, level }, stdout);
  }

  // Synchronous destination keeps appended JSON lines intact even on abrupt exit.
  const fileStream = pino.destination({ dest: logFile, append: true, mkdir: true, sync: true });
  return pino(
    { base: null, level },
    pino.multistream([
      { level: "trace", stream: stdout },
      { level: "trace", stream: fileStream }
    ])
  );
}

export const logger = createLogger();
