// Local-LLM grouping. Talks to Ollama (/api/chat) or any OpenAI-compatible
// server (/v1/chat/completions) running on your machine. Nothing leaves localhost.

import { CHROME_GROUP_COLORS, colorForKey, planGroups } from "./heuristic.js";

const SYSTEM_PROMPT = `You organise browser tabs into groups.
You will receive a JSON list of tabs (id, title, url) and a list of existing group names.
Return ONLY a JSON object of the form:
{"groups":[{"name":"Short Name","color":"blue","tabIds":[1,2]}]}

Rules:
- Group by task or topic (e.g. "Flight Booking", "React Docs", "Work Email"), not just by website, unless the website is the topic.
- Reuse an existing group name when a tab clearly belongs there.
- Names: 1-3 words, Title Case, no emojis.
- color must be one of: ${CHROME_GROUP_COLORS.join(", ")}.
- Every tab id may appear at most once. Omit tabs that don't fit anywhere.
- Do not invent tab ids. Output JSON only, no commentary.`;

/**
 * @param {{id:number,url:string,title?:string}[]} tabs
 * @param {string[]} existingGroupNames
 * @param {object} settings full settings object
 * @returns {Promise<{name:string,color:string,tabIds:number[]}[]>}
 */
export async function planGroupsWithLLM(tabs, existingGroupNames, settings) {
  const cfg = settings.llm;
  const subset = tabs.slice(0, cfg.maxTabsPerRequest);
  const payload = subset.map((t) => ({
    id: t.id,
    title: (t.title || "").slice(0, 120),
    url: truncateUrl(t.url || t.pendingUrl || ""),
  }));

  const userPrompt =
    `Existing groups: ${JSON.stringify(existingGroupNames)}\n` +
    `Tabs: ${JSON.stringify(payload)}`;

  const raw = await chatCompletion(cfg, SYSTEM_PROMPT, userPrompt);
  const parsed = extractJson(raw);
  const validIds = new Set(subset.map((t) => t.id));
  const plans = sanitize(parsed, validIds, settings.minTabsPerGroup);

  if (plans.length === 0) {
    // Model gave us nothing useful – fall back to heuristics so the user still gets groups.
    return planGroups(tabs, settings);
  }
  return plans;
}

export async function testConnection(cfg) {
  const started = Date.now();
  if (cfg.provider === "chrome") {
    const state = await chromeModelAvailability();
    if (state !== "available") {
      throw new Error(
        state === "unavailable"
          ? "Chrome built-in model not supported on this device/Chrome version (needs Chrome 138+, 22 GB free disk, 4 GB+ VRAM or 16 GB RAM)."
          : `Chrome built-in model is ${state}. Click Test again in a minute – Chrome downloads it in the background.`,
      );
    }
  }
  const raw = await chatCompletion(cfg, "Reply with the single word: pong", "ping", 10000);
  return { ok: true, ms: Date.now() - started, reply: raw.trim().slice(0, 80) };
}

/**
 * Cheap liveness probe so we can fall back to heuristics instantly when the
 * local server isn't running (instead of waiting on a long timeout).
 * Never throws.
 */
export async function checkAvailability(cfg, timeoutMs = 1500) {
  try {
    if (cfg.provider === "chrome") {
      return (await chromeModelAvailability()) === "available";
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const base = cfg.baseUrl.replace(/\/+$/, "");
    const url = cfg.provider === "ollama" ? `${base}/api/tags` : `${base}/v1/models`;
    try {
      const res = await fetch(url, { signal: controller.signal });
      return res.ok;
    } finally {
      clearTimeout(timer);
    }
  } catch {
    return false;
  }
}

// ---- Chrome built-in Prompt API (Gemini Nano) ----
// https://developer.chrome.com/docs/extensions/ai/prompt-api

async function chromeModelAvailability() {
  if (typeof LanguageModel === "undefined") return "unavailable";
  try {
    const state = await LanguageModel.availability();
    // Kick off the download if Chrome says it can but hasn't yet.
    if (state === "downloadable") {
      LanguageModel.create().catch(() => {});
    }
    return state;
  } catch {
    return "unavailable";
  }
}

async function chromePrompt(system, user) {
  const session = await LanguageModel.create({
    initialPrompts: [{ role: "system", content: system }],
    temperature: 0.1,
    topK: 3,
  });
  try {
    return await session.prompt(user);
  } finally {
    session.destroy?.();
  }
}

async function chatCompletion(cfg, system, user, timeoutOverride) {
  if (cfg.provider === "chrome") return chromePrompt(system, user);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutOverride ?? cfg.timeoutMs ?? 30000);
  const base = cfg.baseUrl.replace(/\/+$/, "");
  try {
    if (cfg.provider === "ollama") {
      const res = await fetch(`${base}/api/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          model: cfg.model,
          stream: false,
          format: "json",
          options: { temperature: 0.1 },
          messages: [
            { role: "system", content: system },
            { role: "user", content: user },
          ],
        }),
      });
      if (!res.ok) throw new Error(`Ollama HTTP ${res.status}: ${await res.text()}`);
      const data = await res.json();
      return data.message?.content ?? "";
    }

    // OpenAI-compatible (LM Studio, llama.cpp server, vLLM, Jan, etc.)
    const headers = { "Content-Type": "application/json" };
    if (cfg.apiKey) headers.Authorization = `Bearer ${cfg.apiKey}`;
    const res = await fetch(`${base}/v1/chat/completions`, {
      method: "POST",
      headers,
      signal: controller.signal,
      body: JSON.stringify({
        model: cfg.model,
        temperature: 0.1,
        messages: [
          { role: "system", content: system },
          { role: "user", content: user },
        ],
      }),
    });
    if (!res.ok) throw new Error(`LLM HTTP ${res.status}: ${await res.text()}`);
    const data = await res.json();
    return data.choices?.[0]?.message?.content ?? "";
  } finally {
    clearTimeout(timer);
  }
}

function truncateUrl(url) {
  try {
    const u = new URL(url);
    const path = u.pathname.length > 60 ? u.pathname.slice(0, 60) + "…" : u.pathname;
    return `${u.hostname}${path}`;
  } catch {
    return url.slice(0, 100);
  }
}

export function extractJson(text) {
  if (!text) return null;
  // Strip code fences if the model added them.
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1] : text;
  const start = candidate.indexOf("{");
  const end = candidate.lastIndexOf("}");
  if (start === -1 || end === -1) return null;
  try {
    return JSON.parse(candidate.slice(start, end + 1));
  } catch {
    return null;
  }
}

export function sanitize(parsed, validIds, minTabsPerGroup = 1) {
  const groups = Array.isArray(parsed?.groups) ? parsed.groups : [];
  const seen = new Set();
  const out = [];
  for (const g of groups) {
    const name = String(g?.name || "").trim().slice(0, 40);
    if (!name) continue;
    const ids = [];
    for (const id of Array.isArray(g.tabIds) ? g.tabIds : []) {
      const n = Number(id);
      if (validIds.has(n) && !seen.has(n)) {
        seen.add(n);
        ids.push(n);
      }
    }
    if (ids.length < minTabsPerGroup) continue;
    const color = CHROME_GROUP_COLORS.includes(g.color) ? g.color : colorForKey(name);
    out.push({ name, color, tabIds: ids });
  }
  return out;
}
