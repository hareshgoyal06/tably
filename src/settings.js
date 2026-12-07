// Shared settings schema + helpers. Used by background, popup and options.

export const DEFAULT_SETTINGS = {
  // Automatically group tabs as they are opened / navigated.
  autoGroup: true,
  // "heuristic" (offline, domain based) or "llm" (local model, semantic).
  mode: "heuristic",
  // Minimum number of tabs sharing a group key before a group is created.
  minTabsPerGroup: 2,
  // Collapse groups that do not contain the active tab after grouping.
  collapseInactive: false,
  // Domains (hostnames) that should never be grouped. One per line in the UI.
  excludedDomains: [],
  // Debounce window (ms) between a tab change and a regroup pass.
  debounceMs: 1500,

  // ---- Local LLM settings ----
  llm: {
    // "ollama" or "openai" (any OpenAI compatible server: LM Studio, llama.cpp, vLLM ...)
    provider: "ollama",
    baseUrl: "http://localhost:11434",
    model: "llama3.2",
    // Max tabs to send to the model in one request (keeps prompts small on small models).
    maxTabsPerRequest: 40,
    timeoutMs: 30000,
  },
};

export async function getSettings() {
  const stored = await chrome.storage.sync.get("settings");
  return deepMerge(DEFAULT_SETTINGS, stored.settings || {});
}

export async function saveSettings(partial) {
  const current = await getSettings();
  const next = deepMerge(current, partial);
  await chrome.storage.sync.set({ settings: next });
  return next;
}

export function deepMerge(base, override) {
  const out = Array.isArray(base) ? [...base] : { ...base };
  for (const [k, v] of Object.entries(override || {})) {
    if (v && typeof v === "object" && !Array.isArray(v) && base && typeof base[k] === "object" && !Array.isArray(base[k])) {
      out[k] = deepMerge(base[k], v);
    } else {
      out[k] = v;
    }
  }
  return out;
}
