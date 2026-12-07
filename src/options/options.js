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
  const res = await chrome.runtime.sendMessage({ type: "testLLM", cfg: readLlmForm() });
  $("testLlm").disabled = false;
  if (res?.ok) {
    out.textContent = `OK in ${res.ms} ms – "${res.reply}"`;
  } else {
    out.className = "error";
    out.textContent = res?.error || "Failed";
  }
});

load();
