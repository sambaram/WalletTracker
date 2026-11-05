import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export interface PgpassQuery {
  readonly host: string;
  readonly port: number | string;
  readonly database: string;
  readonly user: string;
}

export interface PgpassEntry {
  readonly host: string;
  readonly port: string;
  readonly database: string;
  readonly user: string;
  readonly password: string;
  readonly lineNumber: number;
}

export class PgpassResolutionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PgpassResolutionError";
  }
}

/**
 * Returns the default pgpass file path according to platform conventions:
 * 1. PGPASSFILE environment variable (if non-empty).
 * 2. On Windows: %APPDATA%\postgresql\pgpass.conf (or ~/.pgpass fallback if APPDATA is unset).
 * 3. On POSIX: ~/.pgpass.
 */
export function resolvePgpassFilePath(): string {
  const envCustom = process.env["PGPASSFILE"]?.trim();
  if (envCustom) {
    return envCustom;
  }

  if (process.platform === "win32") {
    const appData = process.env["APPDATA"]?.trim();
    if (appData) {
      return join(appData, "postgresql", "pgpass.conf");
    }
  }

  return join(homedir(), ".pgpass");
}

/**
 * Parses raw .pgpass line content taking backslash escaping into account.
 * Format: hostname:port:database:username:password
 * Colons (:) and backslashes (\) can be escaped with backslash (\: and \\).
 */
export function parsePgpassLine(line: string, lineNumber: number): PgpassEntry | null {
  const trimmed = line.trim();
  if (!trimmed || trimmed.startsWith("#")) {
    return null;
  }

  const fields: string[] = [];
  let current = "";
  let escaped = false;

  for (let i = 0; i < line.length; i++) {
    const char = line[i];

    if (escaped) {
      current += char;
      escaped = false;
    } else if (char === "\\") {
      escaped = true;
    } else if (char === ":") {
      fields.push(current);
      current = "";
    } else {
      current += char;
    }
  }

  if (escaped) {
    // Trailing unescaped backslash
    current += "\\";
  }
  fields.push(current);

  if (fields.length !== 5) {
    throw new PgpassResolutionError(
      `Malformed entry in pgpass file at line ${lineNumber}: expected 5 colon-separated fields, found ${fields.length}.`,
    );
  }

  const host = fields[0]!;
  const port = fields[1]!;
  const database = fields[2]!;
  const user = fields[3]!;
  const password = fields[4]!;

  return {
    host,
    port,
    database,
    user,
    password,
    lineNumber,
  };
}

/**
 * Evaluates whether a pgpass field matches a query target.
 * Supports exact match or wildcard '*'.
 */
function fieldMatches(pattern: string, actual: string): boolean {
  if (pattern === "*") {
    return true;
  }
  return pattern.toLowerCase() === actual.toLowerCase();
}

/**
 * Parses the complete pgpass content and searches for matching entries.
 * Rejects ambiguous multiple matching entries to prevent accidental credential confusion.
 */
export function findMatchingPgpassEntry(
  content: string,
  query: PgpassQuery,
): PgpassEntry | null {
  const lines = content.split(/\r?\n/);
  const matchedEntries: PgpassEntry[] = [];

  for (let i = 0; i < lines.length; i++) {
    const lineNumber = i + 1;
    const entry = parsePgpassLine(lines[i]!, lineNumber);
    if (!entry) {
      continue;
    }

    const hostMatch = fieldMatches(entry.host, query.host);
    const portMatch = entry.port === "*" || entry.port === String(query.port);
    const dbMatch = fieldMatches(entry.database, query.database);
    const userMatch = fieldMatches(entry.user, query.user);

    if (hostMatch && portMatch && dbMatch && userMatch) {
      matchedEntries.push(entry);
    }
  }

  if (matchedEntries.length === 0) {
    return null;
  }

  if (matchedEntries.length > 1) {
    const linesList = matchedEntries.map((e) => e.lineNumber).join(", ");
    throw new PgpassResolutionError(
      `Ambiguous pgpass configuration: multiple matching entries found for host '${query.host}', user '${query.user}', database '${query.database}' at lines [${linesList}]. Refusing execution to prevent incorrect credential usage.`,
    );
  }

  const result = matchedEntries[0];
  return result ?? null;
}

/**
 * Resolves the PostgreSQL password from pgpass.conf (or PGPASSFILE / ~/.pgpass).
 * Returns the plain password string purely in memory, or undefined if no file or entry exists.
 * Does NOT print or leak the password in any error or exception message.
 */
export function resolvePgpassPassword(
  query: PgpassQuery,
  explicitPath?: string,
): string | undefined {
  const filePath = explicitPath ?? resolvePgpassFilePath();

  if (!existsSync(filePath)) {
    return undefined;
  }

  let content: string;
  try {
    content = readFileSync(filePath, "utf8");
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new PgpassResolutionError(`Failed to read pgpass file at '${filePath}': ${msg}`);
  }

  const matched = findMatchingPgpassEntry(content, query);
  return matched?.password;
}
