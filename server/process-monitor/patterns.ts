export interface CommandMatcher {
  raw: string;
  port: number | null;
  matchesCommand: (cmd: string) => boolean;
}

const PATTERN_CACHE_MAX = 32;
const compiledPatternCache = new Map<string, readonly CommandMatcher[]>();

const PORT_TOKEN_RE = /(?:^|\s)port:(\d{1,5})(?=\s|$)/i;

function normalizePort(port: string): string {
  return port.trim().replace(/^:+/, "");
}

/**
 * Compiles newline-separated substring or `/regex/flags` patterns.
 * Supports an optional `port:<n>` qualifier (e.g. `conflux-core-review-server port:4317` or `port:4317`).
 * Strips stateful `g` and `y` regex flags so repeated `.test()` calls never alternate.
 */
export function compileCommandPatterns(raw: string): readonly CommandMatcher[] {
  const cached = compiledPatternCache.get(raw);
  if (cached) return cached;

  const matchers: CommandMatcher[] = [];
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;

    let port: number | null = null;
    let commandPart = trimmed;
    const portMatch = trimmed.match(PORT_TOKEN_RE);
    if (portMatch) {
      const parsedPort = Number.parseInt(portMatch[1]!, 10);
      if (parsedPort >= 1 && parsedPort <= 65535) {
        port = parsedPort;
        commandPart = trimmed.replace(PORT_TOKEN_RE, " ").trim();
      }
    }

    if (!commandPart) {
      if (port !== null) {
        matchers.push({ raw: trimmed, port, matchesCommand: () => true });
      }
      continue;
    }

    const regexMatch = commandPart.match(/^\/(.+)\/([gimsuy]*)$/);
    if (regexMatch) {
      const safeFlags = (regexMatch[2] || "i").replace(/[gy]/g, "");
      try {
        const re = new RegExp(regexMatch[1]!, safeFlags);
        matchers.push({ raw: trimmed, port, matchesCommand: (cmd) => re.test(cmd) });
        continue;
      } catch {
        // Fall through to case-insensitive substring match on invalid regex.
      }
    }
    const needle = commandPart.toLowerCase();
    matchers.push({
      raw: trimmed,
      port,
      matchesCommand: (cmd) => cmd.toLowerCase().includes(needle),
    });
  }

  if (compiledPatternCache.size >= PATTERN_CACHE_MAX) {
    const oldest = compiledPatternCache.keys().next().value;
    if (oldest !== undefined) compiledPatternCache.delete(oldest);
  }
  compiledPatternCache.set(raw, matchers);
  return matchers;
}

export function findMatchingPattern(
  matchers: readonly CommandMatcher[],
  commandLine: string,
  displayCommand: string,
  listeningPorts?: readonly string[],
): string | null {
  if (matchers.length === 0) return null;
  let normalizedPorts: Set<string> | null = null;
  for (const matcher of matchers) {
    if (matcher.port !== null) {
      if (!listeningPorts || listeningPorts.length === 0) continue;
      if (!normalizedPorts) {
        normalizedPorts = new Set(listeningPorts.map(normalizePort));
      }
      if (!normalizedPorts.has(String(matcher.port))) continue;
    }
    if (matcher.matchesCommand(commandLine) || matcher.matchesCommand(displayCommand)) {
      return matcher.raw;
    }
  }
  return null;
}

export function matchesAnyPattern(
  matchers: readonly CommandMatcher[],
  commandLine: string,
  displayCommand: string,
  listeningPorts?: readonly string[],
): boolean {
  return findMatchingPattern(matchers, commandLine, displayCommand, listeningPorts) !== null;
}
