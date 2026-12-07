import { getSettings, saveSettings } from "../settings.js";

const $ = (id) => document.getElementById(id);

function readLlmForm() {
  return {
    provider: $("provider").value,
    baseUrl: $("baseUrl").value.trim(),
    model: $("model").value.trim(),
    maxTabsPerRequest: Number($("maxTabsPerRequest").value) || 40,
    timeoutMs: Number($("timeoutMs").value) || 30000,
  };
}

/**
 * Ensure the extension may contact the configured LLM host. localhost is granted
 * in the manifest; anything else (e.g. a LAN machine) is requested on demand.
 * Must be called from a user gesture (button click).
 */
async function ensureHostPermission(baseUrl) {
  let origin;
  try {
    const u = new URL(baseUrl);
    if (["localhost", "127.0.0.1"].includes(u.hostname)) return { ok: true };
    origin = `${u.protocol}//${u.hostname}${u.port ? ":" + u.port : ""}/*`;
  } catch {
    return { ok: false, error: "Base URL is not a valid URL (e.g. http://192.168.1.20:11203)" };
  }
  const has = await chrome.permissions.contains({ origins: [origin] });
  if (has) return { ok: true };
  const granted = await chrome.permissions.request({ origins: [origin] });
  return granted ? { ok: true } : { ok: false, error: `Permission to contact ${origin} was denied` };
}

function syncModeUI() {
  $("llmSettings").classList.toggle("disabled", !$("modeLlm").checked);
  const isChrome = $("provider").value === "chrome";
  $("serverFields").style.display = isChrome ? "none" : "";
  $("chromeHint").style.display = isChrome ? "" : "none";
  $("ollamaHint").style.display = isChrome ? "none" : "";
}

async function load() {
  const s = await getSettings();
  $("autoGroup").checked = s.autoGroup;
  $("collapseInactive").checked = s.collapseInactive;
  $("minTabsPerGroup").value = s.minTabsPerGroup;
  $("debounceMs").value = s.debounceMs;
  $("excludedDomains").value = (s.excludedDomains || []).join("\n");
  $("modeHeuristic").checked = s.mode === "heuristic";
  $("modeLlm").checked = s.mode === "llm";
  $("provider").value = s.llm.provider;
  $("baseUrl").value = s.llm.baseUrl;
  $("model").value = s.llm.model;
  $("maxTabsPerRequest").value = s.llm.maxTabsPerRequest;
  $("timeoutMs").value = s.llm.timeoutMs;
  syncModeUI();
}

$("modeHeuristic").addEventListener("change", syncModeUI);
$("modeLlm").addEventListener("change", syncModeUI);

$("provider").addEventListener("change", () => {
  syncModeUI();
  // Offer sensible default ports when switching providers and the URL is still a default.
  const url = $("baseUrl").value.trim();
  if ($("provider").value === "openai" && (url === "" || url === "http://localhost:11434")) {
    $("baseUrl").value = "http://localhost:1234";
  } else if ($("provider").value === "ollama" && (url === "" || url === "http://localhost:1234")) {
    $("baseUrl").value = "http://localhost:11434";
  }
});

$("save").addEventListener("click", async () => {
  if ($("modeLlm").checked && $("provider").value !== "chrome") {
    const perm = await ensureHostPermission($("baseUrl").value.trim());
    if (!perm.ok) {
      $("saveStatus").textContent = perm.error;
      $("saveStatus").className = "error";
      return;
    }
  }
  $("saveStatus").className = "";
  await saveSettings({
    autoGroup: $("autoGroup").checked,
    collapseInactive: $("collapseInactive").checked,
    minTabsPerGroup: Math.max(1, Number($("minTabsPerGroup").value) || 2),
    debounceMs: Math.max(0, Number($("debounceMs").value) || 0),
    excludedDomains: $("excludedDomains")
      .value.split("\n")
      .map((s) => s.trim())
      .filter(Boolean),
    mode: $("modeLlm").checked ? "llm" : "heuristic",
    llm: readLlmForm(),
  });
  $("saveStatus").textContent = "Saved";
  setTimeout(() => ($("saveStatus").textContent = ""), 1500);
});

$("testLlm").addEventListener("click", async () => {
  const out = $("testResult");
  out.className = "";
  out.textContent = "Testing…";
  $("testLlm").disabled = true;
  const cfg = readLlmForm();
  if (cfg.provider !== "chrome") {
    const perm = await ensureHostPermission(cfg.baseUrl);
    if (!perm.ok) {
      $("testLlm").disabled = false;
      out.className = "error";
      out.textContent = perm.error;
      return;
    }
  }
  const res = await chrome.runtime.sendMessage({ type: "testLLM", cfg });
  $("testLlm").disabled = false;
  if (res?.ok) {
    out.textContent = `OK in ${res.ms} ms – "${res.reply}"`;
  } else {
    out.className = "error";
    out.textContent = res?.error || "Failed";
  }
});

load();
