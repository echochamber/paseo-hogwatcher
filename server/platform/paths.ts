import { realpath } from "node:fs/promises";
import path from "node:path";

export function normalizePathForCompare(
  rawPath: string,
  platform: NodeJS.Platform = process.platform,
): string {
  const pathImpl = platform === "win32" ? path.win32 : path.posix;
  const normalized = pathImpl.normalize(rawPath).replace(/[\\/]+$/, "");
  if (platform === "win32") {
    return normalized.toLowerCase();
  }
  return normalized || "/";
}

export function isInsideDir(
  candidatePath: string,
  rootDir: string,
  platform: NodeJS.Platform = process.platform,
): boolean {
  const pathImpl = platform === "win32" ? path.win32 : path.posix;
  const normCandidate = normalizePathForCompare(candidatePath, platform);
  const normRoot = normalizePathForCompare(rootDir, platform);
  if (!normRoot || normRoot === "/" || /^[a-z]:$/.test(normRoot)) {
    return false;
  }
  const rel = pathImpl.relative(normRoot, normCandidate);
  if (rel === "") return true;
  if (rel.startsWith("..") || pathImpl.isAbsolute(rel)) return false;
  return true;
}

const REALPATH_CACHE_MAX = 1000;
const REALPATH_CACHE_TTL_MS = 60_000;

interface RealpathCacheEntry {
  resolved: string;
  expiresAtMs: number;
}

const realpathCache = new Map<string, RealpathCacheEntry>();

export function clearRealpathCache(): void {
  realpathCache.clear();
}

export async function safeRealpath(rawPath: string): Promise<string> {
  const nowMs = Date.now();
  const cached = realpathCache.get(rawPath);
  if (cached && cached.expiresAtMs > nowMs) {
    return cached.resolved;
  }

  let resolved = rawPath;
  try {
    resolved = await realpath(rawPath);
  } catch {
    resolved = rawPath;
  }

  if (realpathCache.has(rawPath)) {
    realpathCache.delete(rawPath);
  } else if (realpathCache.size >= REALPATH_CACHE_MAX) {
    const oldest = realpathCache.keys().next().value;
    if (oldest !== undefined) realpathCache.delete(oldest);
  }
  realpathCache.set(rawPath, { resolved, expiresAtMs: nowMs + REALPATH_CACHE_TTL_MS });
  return resolved;
}

export function normalizeExecutableName(name: string): string {
  const base = path.posix.basename(name.replace(/\\/g, "/")).trim().toLowerCase();
  return base.endsWith(".exe") ? base.slice(0, -4) : base;
}

export function summarizeCommandLine(executable: string, commandLine?: string): string {
  const fallback = path.posix.basename(executable.replace(/\\/g, "/")).trim() || executable.trim();
  if (!commandLine || !commandLine.trim()) return fallback;
  const tokens = tokenizeCommandLine(commandLine);
  if (tokens.length === 0) return fallback;
  const first = path.posix.basename(tokens[0]!.replace(/\\/g, "/")) || tokens[0]!;
  const rest = tokens.slice(1, 3).join(" ");
  const combined = rest ? `${first} ${rest}` : first;
  return combined.length > 60 ? `${combined.slice(0, 59)}...` : combined;
}

/** Splits a command line preserving quoted paths (e.g. `"C:\Program Files\nodejs\node.exe"`). */
export function tokenizeCommandLine(commandLine: string): string[] {
  const tokens: string[] = [];
  let current = "";
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < commandLine.length; i += 1) {
    const ch = commandLine[i]!;
    if (quote) {
      if (ch === quote) {
        quote = null;
      } else {
        current += ch;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (/\s/.test(ch)) {
      if (current.length > 0) {
        tokens.push(current);
        current = "";
      }
      continue;
    }
    current += ch;
  }
  if (current.length > 0) tokens.push(current);
  return tokens;
}
