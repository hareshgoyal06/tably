// Offline, zero-dependency grouping. Groups tabs by "site" (registrable domain)
// and produces a friendly group name + stable colour.
//
// Exports pure functions so they can be unit tested in Node.

export const CHROME_GROUP_COLORS = [
  "grey", "blue", "red", "yellow", "green", "pink", "purple", "cyan", "orange",
];

// Multi-part public suffixes we care about. Not exhaustive (no PSL dependency),
// but covers the overwhelmingly common cases.
const MULTI_PART_TLDS = new Set([
  "co.uk", "org.uk", "ac.uk", "gov.uk", "co.jp", "co.kr", "co.in", "com.au",
  "net.au", "org.au", "com.br", "com.cn", "com.mx", "com.tr", "com.sg",
  "co.nz", "co.za", "com.ar", "com.hk", "com.tw",
]);

// Friendly names for sites whose domain label isn't a great group title.
const KNOWN_NAMES = {
  "github.com": "GitHub",
  "gitlab.com": "GitLab",
  "stackoverflow.com": "Stack Overflow",
  "youtube.com": "YouTube",
  "google.com": "Google",
  "docs.google.com": "Google Docs",
  "mail.google.com": "Gmail",
  "calendar.google.com": "Calendar",
  "drive.google.com": "Drive",
  "meet.google.com": "Meet",
  "linkedin.com": "LinkedIn",
  "x.com": "X",
  "twitter.com": "X",
  "reddit.com": "Reddit",
  "notion.so": "Notion",
  "figma.com": "Figma",
  "atlassian.net": "Jira",
  "slack.com": "Slack",
  "chatgpt.com": "ChatGPT",
  "openai.com": "OpenAI",
  "claude.ai": "Claude",
  "huggingface.co": "Hugging Face",
  "localhost": "Localhost",
};

// Google subdomains are distinct products; keep them as separate groups.
const SUBDOMAIN_SPLIT_HOSTS = new Set(["google.com"]);

export function parseHost(url) {
  try {
    const u = new URL(url);
    if (!/^https?:$/.test(u.protocol)) return null;
    return u.hostname.toLowerCase();
  } catch {
    return null;
  }
}

export function registrableDomain(host) {
  if (!host) return null;
  if (host === "localhost" || /^[\d.]+$/.test(host) || host.endsWith(".local")) return host;
  const parts = host.split(".");
  if (parts.length <= 2) return host;
  const lastTwo = parts.slice(-2).join(".");
  if (MULTI_PART_TLDS.has(lastTwo)) return parts.slice(-3).join(".");
  return lastTwo;
}

/** Key used to bucket a tab. Returns null if the tab should not be grouped. */
export function groupKeyForUrl(url, excludedDomains = []) {
  const host = parseHost(url);
  if (!host) return null;
  const domain = registrableDomain(host);
  if (!domain) return null;
  for (const ex of excludedDomains) {
    const e = ex.trim().toLowerCase();
    if (!e) continue;
    if (host === e || host.endsWith("." + e) || domain === e) return null;
  }
  if (SUBDOMAIN_SPLIT_HOSTS.has(domain)) {
    const stripped = host.replace(/^www\./, "");
    return stripped;
  }
  return domain;
}

export function titleForKey(key) {
  if (KNOWN_NAMES[key]) return KNOWN_NAMES[key];
  const domain = registrableDomain(key) || key;
  if (KNOWN_NAMES[domain] && !SUBDOMAIN_SPLIT_HOSTS.has(domain)) return KNOWN_NAMES[domain];
  // "docs.example.co.uk" -> "Docs Example"; "example.com" -> "Example"
  const labels = key.split(".");
  const tldCount = MULTI_PART_TLDS.has(labels.slice(-2).join(".")) ? 2 : 1;
  const meaningful = labels.length > tldCount ? labels.slice(0, -tldCount) : labels;
  const words = meaningful.filter((l) => l !== "www").map(capitalize);
  return words.join(" ") || key;
}

export function colorForKey(key) {
  let h = 0;
  for (let i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) >>> 0;
  // skip "grey" for hashed colours so groups are visually distinct
  const palette = CHROME_GROUP_COLORS.slice(1);
  return palette[h % palette.length];
}

function capitalize(s) {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/**
 * Plan groups for a set of tabs.
 * @param {{id:number,url:string,title?:string}[]} tabs
 * @param {{minTabsPerGroup:number, excludedDomains:string[]}} opts
 * @returns {{name:string,color:string,tabIds:number[]}[]}
 */
export function planGroups(tabs, opts) {
  const buckets = new Map();
  for (const t of tabs) {
    const key = groupKeyForUrl(t.url || t.pendingUrl || "", opts.excludedDomains || []);
    if (!key) continue;
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(t.id);
  }
  const plans = [];
  for (const [key, ids] of buckets) {
    if (ids.length < (opts.minTabsPerGroup ?? 2)) continue;
    plans.push({ name: titleForKey(key), color: colorForKey(key), tabIds: ids });
  }
  return plans;
}
