/**
 * Logging for the PatchDocket MCP server.
 *
 * The stdio transport uses stdout exclusively for framed JSON-RPC messages.
 * Any stray byte written to stdout (a stray `console.log`, an uncaught
 * dependency log line, etc.) corrupts the protocol stream. Every log line in
 * this package therefore goes to stderr, never stdout, and callers can
 * silence logging entirely for strict environments.
 */

const LEVELS = ["silent", "error", "warn", "info", "debug"] as const;
export type LogLevel = (typeof LEVELS)[number];

function parseLevel(value: string | undefined): LogLevel {
  if (value !== undefined && (LEVELS as readonly string[]).includes(value)) {
    return value as LogLevel;
  }
  return "info";
}

export interface Logger {
  readonly level: LogLevel;
  debug(message: string, details?: Record<string, unknown>): void;
  info(message: string, details?: Record<string, unknown>): void;
  warn(message: string, details?: Record<string, unknown>): void;
  error(message: string, details?: Record<string, unknown>): void;
}

function rank(level: LogLevel): number {
  return LEVELS.indexOf(level);
}

function write(prefix: string, message: string, details?: Record<string, unknown>): void {
  const line = details === undefined ? `${prefix} ${message}` : `${prefix} ${message} ${JSON.stringify(details)}`;
  // stderr only -- see module docblock.
  process.stderr.write(`${line}\n`);
}

export function createLogger(levelOverride?: string): Logger {
  const level = parseLevel(levelOverride ?? process.env.PATCHDOCKET_MCP_LOG_LEVEL);
  return {
    level,
    debug(message, details) {
      if (rank(level) >= rank("debug")) write("[patchdocket-mcp:debug]", message, details);
    },
    info(message, details) {
      if (rank(level) >= rank("info")) write("[patchdocket-mcp:info]", message, details);
    },
    warn(message, details) {
      if (rank(level) >= rank("warn")) write("[patchdocket-mcp:warn]", message, details);
    },
    error(message, details) {
      if (rank(level) >= rank("error")) write("[patchdocket-mcp:error]", message, details);
    },
  };
}

/**
 * Defensively redirects `console.log`/`console.info`/`console.warn` to
 * stderr for the lifetime of the process. This protects stdout framing even
 * if a transitive dependency (or future contributor) calls `console.log`
 * directly instead of using the logger above. Intended to be called once,
 * before the stdio transport connects.
 */
export function guardStdoutFromConsoleLogging(): void {
  const redirect =
    (label: string) =>
    (...args: unknown[]): void => {
      process.stderr.write(`[patchdocket-mcp:console.${label}] ${args.map(String).join(" ")}\n`);
    };
  console.log = redirect("log");
  console.info = redirect("info");
  console.warn = redirect("warn");
  // console.error already targets stderr by default; leave it untouched.
}
