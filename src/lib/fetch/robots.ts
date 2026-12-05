export interface RobotsRules {
  allow: string[];
  disallow: string[];
  crawlDelay?: number;
  source: "robots" | "none";
}

function compileRule(pattern: string): RegExp {
  let p = pattern.trim();
  if (!p) return /^$/;
  const anchored = p.endsWith("$");
  if (anchored) p = p.slice(0, -1);
  const escaped = p
    .replace(/[.+?^${}()|[\]\\]/g, "\\$&")
    .replace(/\*/g, ".*");
  return new RegExp(`^${escaped}${anchored ? "$" : ""}`);
}

export function ruleMatches(pattern: string, path: string): boolean {
  if (!pattern) return false;
  try {
    return compileRule(pattern).test(path);
  } catch {
    return false;
  }
}

export interface RobotsGroup {
  agents: string[];
  allow: string[];
  disallow: string[];
  crawlDelay?: number;
}

export function parseRobots(text: string, userAgent = "FinderBot"): RobotsRules {
  const lines = text.split(/\r?\n/);
  const groups: RobotsGroup[] = [];
  let current: RobotsGroup | null = null;
  let expectingAgents = false;
  const ua = userAgent.toLowerCase();

  for (const raw of lines) {
    const line = raw.replace(/#.*$/, "").trim();
    if (!line) continue;
    const idx = line.indexOf(":");
    if (idx === -1) continue;
    const key = line.slice(0, idx).trim().toLowerCase();
    const value = line.slice(idx + 1).trim();

    if (key === "user-agent") {
      if (!current || !expectingAgents) {
        current = { agents: [], allow: [], disallow: [] };
        groups.push(current);
        expectingAgents = true;
      }
      current.agents.push(value.toLowerCase());
    } else if (key === "allow" || key === "disallow") {
      if (!current) continue;
      expectingAgents = false;
      if (value) current[key].push(value);
    } else if (key === "crawl-delay") {
      if (!current) continue;
      const n = Number(value);
      if (Number.isFinite(n) && n >= 0) current.crawlDelay = n;
    }
  }

  const specific = groups.filter((g) => g.agents.some((a) => a !== "*" && ua.includes(a)));
  const selected = specific.length ? specific : groups.filter((g) => g.agents.includes("*"));
  if (!selected.length) return { allow: [], disallow: [], source: "none" };

  return {
    allow: selected.flatMap((g) => g.allow),
    disallow: selected.flatMap((g) => g.disallow),
    crawlDelay: selected.find((g) => g.crawlDelay !== undefined)?.crawlDelay,
    source: "robots",
  };
}

/** Longest matching rule wins; Allow wins ties. */
export function isPathAllowed(rules: RobotsRules, path: string): boolean {
  if (rules.source === "none") return true;
  let bestAllow = -1;
  let bestDisallow = -1;
  for (const rule of rules.allow) {
    if (ruleMatches(rule, path)) bestAllow = Math.max(bestAllow, rule.length);
  }
  for (const rule of rules.disallow) {
    if (ruleMatches(rule, path)) bestDisallow = Math.max(bestDisallow, rule.length);
  }
  if (bestDisallow === -1) return true;
  return bestAllow >= bestDisallow;
}

export const FINDER_ROBOTS_PATH = /^\/(?:$|robots\.txt)/i;
