export type CommandMatcher = (cmd: string) => boolean;

const PATTERN_CACHE_MAX = 32;
const compiledPatternCache = new Map<string, readonly CommandMatcher[]>();

/**
 * Compiles newline-separated substring or `/regex/flags` patterns.
 * Strips stateful `g` and `y` regex flags so repeated `.test()` calls never alternate.
 */
export function compileCommandPatterns(raw: string): readonly CommandMatcher[] {
  const cached = compiledPatternCache.get(raw);
  if (cached) return cached;

  const matchers: CommandMatcher[] = [];
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const regexMatch = trimmed.match(/^\/(.+)\/([gimsuy]*)$/);
    if (regexMatch) {
      const safeFlags = (regexMatch[2] || "i").replace(/[gy]/g, "");
      try {
        const re = new RegExp(regexMatch[1]!, safeFlags);
        matchers.push((cmd) => re.test(cmd));
        continue;
      } catch {
        // Fall through to case-insensitive substring match on invalid regex.
      }
    }
    const needle = trimmed.toLowerCase();
    matchers.push((cmd) => cmd.toLowerCase().includes(needle));
  }

  if (compiledPatternCache.size >= PATTERN_CACHE_MAX) {
    const oldest = compiledPatternCache.keys().next().value;
    if (oldest !== undefined) compiledPatternCache.delete(oldest);
  }
  compiledPatternCache.set(raw, matchers);
  return matchers;
}

export function matchesAnyPattern(
  matchers: readonly CommandMatcher[],
  commandLine: string,
  displayCommand: string,
): boolean {
  if (matchers.length === 0) return false;
  return matchers.some((fn) => fn(commandLine) || fn(displayCommand));
}
