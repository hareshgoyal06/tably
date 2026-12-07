import { saveSettings } from "../settings.js";

const $ = (id) => document.getElementById(id);

function send(msg) {
  return chrome.runtime.sendMessage(msg);
}

function setStatus(text, isError = false) {
  const el = $("status");
  el.textContent = text;
  el.className = isError ? "error" : "";
}

async function refresh() {
  const res = await send({ type: "getStatus" });
  if (!res?.ok) return setStatus(res?.error || "error", true);
  $("tabCount").textContent = res.tabCount;
  $("groupCount").textContent = res.groupCount;
  $("ungrouped").textContent = res.ungrouped;
  $("autoGroup").checked = !!res.settings.autoGroup;
  const pill = $("mode");
  if (res.settings.mode !== "llm") {
    pill.textContent = "by site";
    pill.title = "Grouping by website (offline)";
  } else if (res.llmOnline) {
    const label = res.settings.llm.provider === "chrome" ? "Chrome AI" : res.settings.llm.model;
    pill.textContent = `LLM · ${label}`;
    pill.title = "Local model is reachable – grouping by topic";
  } else {
    pill.textContent = "LLM offline → by site";
    pill.title = "Local model not running – falling back to grouping by website. Start Ollama / LM Studio to enable topic grouping.";
  }
}

$("groupNow").addEventListener("click", async (e) => {
  e.target.disabled = true;
  setStatus("Grouping…");
  const res = await send({ type: "groupNow" });
  e.target.disabled = false;
  if (res?.ok) setStatus(`Grouped ${res.grouped ?? 0} tabs`);
  else setStatus(res?.error || "Failed", true);
  refresh();
});

$("ungroupAll").addEventListener("click", async () => {
  setStatus("Ungrouping…");
  const res = await send({ type: "ungroupAll" });
  setStatus(res?.ok ? "Done" : res?.error || "Failed", !res?.ok);
  refresh();
});

$("autoGroup").addEventListener("change", async (e) => {
  await saveSettings({ autoGroup: e.target.checked });
  setStatus(e.target.checked ? "Auto-group on" : "Auto-group off");
});

$("openOptions").addEventListener("click", (e) => {
  e.preventDefault();
  chrome.runtime.openOptionsPage();
});

refresh();
