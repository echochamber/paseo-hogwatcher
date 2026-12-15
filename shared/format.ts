export function roundCpu(value: number): number {
  return Math.round(value * 10) / 10;
}

export function normalizePortNumber(raw: string): string {
  return raw.trim().replace(/^:+/, "");
}

export function formatPort(raw: string): string {
  const num = normalizePortNumber(raw);
  return num ? `:${num}` : "";
}

export function collectUniquePorts(ports: Iterable<string>): string[] {
  const set = new Set<string>();
  for (const raw of ports) {
    const formatted = formatPort(raw);
    if (formatted) set.add(formatted);
  }
  return [...set].sort((a, b) => Number(a.slice(1)) - Number(b.slice(1)));
}

export function providerPrefix(spec: string): string {
  const trimmed = spec.trim();
  const idx = trimmed.indexOf("/");
  return idx === -1 ? trimmed : trimmed.slice(0, idx);
}

export function setBoundedMapEntry<K, V>(
  map: Map<K, V>,
  key: K,
  value: V,
  maxSize: number,
): void {
  if (map.has(key)) {
    map.delete(key);
  } else if (map.size >= maxSize) {
    const oldest = map.keys().next().value;
    if (oldest !== undefined) map.delete(oldest);
  }
  map.set(key, value);
}

export function addBoundedSetEntry<T>(set: Set<T>, value: T, maxSize: number): void {
  if (set.has(value)) {
    set.delete(value);
  } else if (set.size >= maxSize) {
    const oldest = set.values().next().value;
    if (oldest !== undefined) set.delete(oldest);
  }
  set.add(value);
}

export function splitPatternLines(raw: string): string[] {
  return raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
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

export type SortMode = "memory" | "cpu" | "time";

export function compareByMetric(sortMode: SortMode) {
  if (sortMode === "cpu") {
    return (
      a: { rssKb: number; cpuPercent: number; elapsedSeconds?: number },
      b: { rssKb: number; cpuPercent: number; elapsedSeconds?: number },
    ) => b.cpuPercent - a.cpuPercent || b.rssKb - a.rssKb;
  }
  if (sortMode === "time") {
    return (
      a: { rssKb: number; cpuPercent: number; elapsedSeconds?: number },
      b: { rssKb: number; cpuPercent: number; elapsedSeconds?: number },
    ) =>
      (b.elapsedSeconds ?? 0) - (a.elapsedSeconds ?? 0) ||
      b.rssKb - a.rssKb ||
      b.cpuPercent - a.cpuPercent;
  }
  return (
    a: { rssKb: number; cpuPercent: number; elapsedSeconds?: number },
    b: { rssKb: number; cpuPercent: number; elapsedSeconds?: number },
  ) => b.rssKb - a.rssKb || b.cpuPercent - a.cpuPercent;
}

export function formatShortUptime(seconds: number): string {
  const clamped = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(clamped / 3600);
  if (hours > 23) return ">1d";
  const mins = Math.floor((clamped % 3600) / 60);
  if (hours > 0) {
    return mins > 0 ? `${hours}h${mins}m` : `${hours}h`;
  }
  if (mins > 0) return `${mins}m`;
  return `${clamped}s`;
}

export function formatMemory(rssKb: number): string {
  if (rssKb >= 1024 * 1024) {
    return `${(rssKb / (1024 * 1024)).toFixed(1)} GB`;
  }
  if (rssKb >= 1024) {
    return `${Math.round(rssKb / 1024)} MB`;
  }
  return `${Math.max(0, Math.round(rssKb))} KB`;
}

export function formatCpu(cpuPercent: number): string {
  if (cpuPercent >= 10) return `${Math.round(cpuPercent)}%`;
  return `${cpuPercent.toFixed(1)}%`;
}

export function formatCompactDuration(seconds: number): string {
  const clamped = Math.max(0, Math.floor(seconds));
  if (clamped >= 86400) {
    const days = Math.floor(clamped / 86400);
    const hours = Math.floor((clamped % 86400) / 3600);
    return hours > 0 ? `${days}d ${hours}h` : `${days}d`;
  }
  const hours = Math.floor(clamped / 3600);
  const mins = Math.floor((clamped % 3600) / 60);
  if (hours > 0) return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
  return `${Math.max(1, mins)}m`;
}

export function formatElapsedHms(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  const days = Math.floor(total / 86400);
  const hours = Math.floor((total % 86400) / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  if (days > 0) return `${pad(days)}-${pad(hours)}:${pad(mins)}:${pad(secs)}`;
  if (hours > 0) return `${pad(hours)}:${pad(mins)}:${pad(secs)}`;
  return `${pad(mins)}:${pad(secs)}`;
}

export function formatOutputAge(seconds: number): string {
  if (seconds < 60) return `${seconds}s ago`;
  return `${formatCompactDuration(seconds)} ago`;
}

export function buildInspectProcessCommand(pid: number, platform?: string): string {
  const safePid = Math.max(1, Math.floor(pid));
  if (platform === "win32") {
    return `Get-CimInstance Win32_Process -Filter "ProcessId=${safePid}" | Format-List ProcessId,ParentProcessId,Name,CommandLine,WorkingSetSize,CreationDate`;
  }
  if (platform === "linux") {
    return `ps -ww -o pid,ppid,pcpu,rss,etime,stat,args -p ${safePid}`;
  }
  return `ps -ww -o pid,ppid,pcpu,rss,etime,stat,command -p ${safePid}`;
}
