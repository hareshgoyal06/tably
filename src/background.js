// Tably – background service worker (MV3).
//
// Listens for tab changes, debounces, and groups ungrouped tabs per window using
// either the offline heuristic or a local LLM. Respects tabs the user manually
// ungrouped until they navigate somewhere new.

import { getSettings } from "./settings.js";
import { planGroups, groupKeyForUrl, titleForKey, colorForKey } from "./grouping/heuristic.js";
import { planGroupsWithLLM, testConnection, checkAvailability } from "./grouping/llm.js";

const NO_GROUP = chrome.tabGroups.TAB_GROUP_ID_NONE; // -1

/** windowId -> timeout handle */
const pendingRuns = new Map();
/** tabIds we are currently moving, so onUpdated(groupId) from our own actions is ignored */
const ourMoves = new Set();
/** windowId currently being processed – prevents overlapping passes */
const inFlight = new Set();
/** Last known LLM liveness, surfaced in the popup. */
let llmState = { online: null, checkedAt: 0 };

// ---------------------------------------------------------------------------
// Event wiring
// ---------------------------------------------------------------------------

chrome.runtime.onInstalled.addListener(async () => {
  const s = await getSettings();
  if (s.autoGroup) scheduleAllWindows();
});

chrome.runtime.onStartup.addListener(scheduleAllWindows);

chrome.tabs.onCreated.addListener((tab) => {
  if (tab.windowId != null) schedule(tab.windowId);
});

chrome.tabs.onUpdated.addListener(async (tabId, changeInfo, tab) => {
  // A URL change means a new "intent" – forget any previous manual ungroup.
  if (changeInfo.url) {
    await forgetUserUngrouped(tabId);
  }

  // Detect manual ungroup (not caused by us).
  if (changeInfo.groupId === NO_GROUP && !ourMoves.has(tabId)) {
    await rememberUserUngrouped(tabId, tab.url);
  }

  if (changeInfo.status === "complete" || changeInfo.url) {
    schedule(tab.windowId);
  }
});

chrome.tabs.onAttached.addListener((_tabId, info) => schedule(info.newWindowId));

chrome.tabs.onRemoved.addListener((tabId) => {
  ourMoves.delete(tabId);
  forgetUserUngrouped(tabId);
});

chrome.commands.onCommand.addListener(async (command) => {
  const win = await chrome.windows.getLastFocused({ windowTypes: ["normal"] });
  if (!win) return;
  if (command === "group-now") await groupWindow(win.id, { force: true });
  if (command === "ungroup-all") await ungroupWindow(win.id);
});

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  (async () => {
    try {
      switch (msg?.type) {
        case "groupNow": {
          const win = await chrome.windows.getLastFocused({ windowTypes: ["normal"] });
          const result = await groupWindow(win.id, { force: true });
          sendResponse({ ok: true, ...result });
          break;
        }
        case "ungroupAll": {
          const win = await chrome.windows.getLastFocused({ windowTypes: ["normal"] });
          await ungroupWindow(win.id);
          sendResponse({ ok: true });
          break;
        }
        case "testLLM": {
          const result = await testConnection(msg.cfg);
          sendResponse({ ok: true, ...result });
          break;
        }
        case "getStatus": {
          const s = await getSettings();
          const win = await chrome.windows.getLastFocused({ windowTypes: ["normal"] });
          const tabs = await chrome.tabs.query({ windowId: win.id });
          const groups = await chrome.tabGroups.query({ windowId: win.id });
          if (s.mode === "llm") {
            llmState = { online: await checkAvailability(s.llm), checkedAt: Date.now() };
          }
          sendResponse({
            ok: true,
            settings: s,
            llmOnline: s.mode === "llm" ? llmState.online : null,
            tabCount: tabs.length,
            ungrouped: tabs.filter((t) => t.groupId === NO_GROUP).length,
            groupCount: groups.length,
          });
          break;
        }
        default:
          sendResponse({ ok: false, error: "unknown message" });
      }
    } catch (e) {
      console.error("[Tably]", e);
      sendResponse({ ok: false, error: String(e?.message || e) });
    }
  })();
  return true; // keep channel open for async response
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "sync" && changes.settings?.newValue?.autoGroup) scheduleAllWindows();
});

// ---------------------------------------------------------------------------
// Scheduling
// ---------------------------------------------------------------------------

async function scheduleAllWindows() {
  const wins = await chrome.windows.getAll({ windowTypes: ["normal"] });
  for (const w of wins) schedule(w.id);
}

async function schedule(windowId) {
  if (windowId == null || windowId === chrome.windows.WINDOW_ID_NONE) return;
  const settings = await getSettings();
  if (!settings.autoGroup) return;
  clearTimeout(pendingRuns.get(windowId));
  pendingRuns.set(
    windowId,
    setTimeout(() => {
      pendingRuns.delete(windowId);
      groupWindow(windowId, { force: false }).catch((e) => console.error("[Tably]", e));
    }, settings.debounceMs ?? 1500),
  );
}

// ---------------------------------------------------------------------------
// Core grouping
// ---------------------------------------------------------------------------

/**
 * Group the ungrouped tabs in a window.
 * @param {number} windowId
 * @param {{force:boolean}} opts force=true ignores "user ungrouped" memory and minTabsPerGroup for joins.
 */
async function groupWindow(windowId, { force }) {
  if (inFlight.has(windowId)) return { skipped: true };
  inFlight.add(windowId);
  try {
    const settings = await getSettings();
    const allTabs = await chrome.tabs.query({ windowId });
    const userUngrouped = force ? new Set() : await getUserUngrouped();
    if (force) await clearUserUngrouped();

    // LLM mode degrades to heuristics when the local model isn't reachable,
    // so Ollama / LM Studio only needs to be running when you want smart groups.
    let useLLM = settings.mode === "llm";
    if (useLLM) {
      useLLM = await checkAvailability(settings.llm);
      llmState = { online: useLLM, checkedAt: Date.now() };
      if (!useLLM) console.info("[Tably] local LLM offline – grouping by site instead");
    }

    const eligible = (t) =>
      !t.pinned &&
      t.id != null &&
      groupKeyForUrl(t.url || t.pendingUrl || "", settings.excludedDomains) !== null;

    // With the LLM and an explicit "Group now", re-plan EVERY tab so tabs can move
    // between groups by purpose. Otherwise only touch loose tabs.
    const regroupAll = useLLM && force;
    const candidates = allTabs.filter(
      (t) => eligible(t) && (regroupAll || (t.groupId === NO_GROUP && !userUngrouped.has(t.id))),
    );
    if (candidates.length === 0) return { grouped: 0, created: 0 };

    const existingGroups = await chrome.tabGroups.query({ windowId });
    const byTitle = new Map();
    const groupContext = []; // {name, tabs:[titles]} for the LLM
    for (const g of existingGroups) {
      if (!g.title) continue;
      byTitle.set(normalizeTitle(g.title), g.id);
      if (!regroupAll) {
        groupContext.push({
          name: g.title,
          tabs: allTabs.filter((t) => t.groupId === g.id).map((t) => t.title || t.url || ""),
        });
      }
    }

    let plans;
    let remaining = candidates;
    let joinedCount = 0;

    if (!useLLM) {
      // 1) Join existing groups whose title matches the tab's heuristic title.
      remaining = [];
      const joins = new Map(); // groupId -> tabIds
      for (const t of candidates) {
        const key = groupKeyForUrl(t.url || t.pendingUrl || "", settings.excludedDomains);
        const gid = byTitle.get(normalizeTitle(titleForKey(key)));
        if (gid != null) {
          if (!joins.has(gid)) joins.set(gid, []);
          joins.get(gid).push(t.id);
        } else {
          remaining.push(t);
        }
      }
      for (const [gid, ids] of joins) {
        await addToGroup(gid, ids);
        joinedCount += ids.length;
      }
      // 2) Plan brand-new groups for the rest.
      plans = planGroups(remaining, settings);
    } else {
      try {
        plans = await planGroupsWithLLM(candidates, groupContext, settings);
        if (regroupAll) {
          // Fresh plan: dissolve old groups first so names/colours come from the new plan.
          const ids = candidates.filter((t) => t.groupId !== NO_GROUP).map((t) => t.id);
          if (ids.length) {
            markOurs(ids);
            await chrome.tabs.ungroup(ids);
          }
          byTitle.clear();
        }
      } catch (e) {
        console.warn("[Tably] LLM call failed, falling back to heuristics:", e?.message || e);
        llmState = { online: false, checkedAt: Date.now() };
        plans = planGroups(candidates, settings);
      }
    }

    let created = 0;
    let grouped = joinedCount;
    for (const plan of plans) {
      const gid = byTitle.get(normalizeTitle(plan.name));
      if (gid != null) {
        await addToGroup(gid, plan.tabIds);
      } else {
        const newGid = await createGroup(windowId, plan);
        byTitle.set(normalizeTitle(plan.name), newGid);
        created++;
      }
      grouped += plan.tabIds.length;
    }

    if (settings.collapseInactive) await collapseInactiveGroups(windowId);

    return { grouped, created };
  } finally {
    inFlight.delete(windowId);
  }
}

async function createGroup(windowId, plan) {
  markOurs(plan.tabIds);
  const gid = await chrome.tabs.group({ tabIds: plan.tabIds, createProperties: { windowId } });
  await chrome.tabGroups.update(gid, {
    title: plan.name,
    color: plan.color || colorForKey(plan.name),
  });
  return gid;
}

async function addToGroup(groupId, tabIds) {
  if (tabIds.length === 0) return;
  markOurs(tabIds);
  try {
    await chrome.tabs.group({ tabIds, groupId });
  } catch (e) {
    // Group may have vanished between query and update; create a fresh one instead.
    console.warn("[Tably] addToGroup failed, skipping", e);
  }
}

async function ungroupWindow(windowId) {
  const tabs = await chrome.tabs.query({ windowId });
  const ids = tabs.filter((t) => t.groupId !== NO_GROUP).map((t) => t.id);
  if (ids.length === 0) return;
  markOurs(ids);
  await chrome.tabs.ungroup(ids);
  // Remember these so auto mode doesn't immediately regroup them.
  await rememberManyUserUngrouped(ids);
}

async function collapseInactiveGroups(windowId) {
  const [active] = await chrome.tabs.query({ windowId, active: true });
  const groups = await chrome.tabGroups.query({ windowId });
  for (const g of groups) {
    const shouldCollapse = active?.groupId !== g.id;
    if (g.collapsed !== shouldCollapse) {
      try {
        await chrome.tabGroups.update(g.id, { collapsed: shouldCollapse });
      } catch {
        /* user may be dragging; ignore */
      }
    }
  }
}

function markOurs(tabIds) {
  for (const id of tabIds) ourMoves.add(id);
  setTimeout(() => {
    for (const id of tabIds) ourMoves.delete(id);
  }, 2000);
}

function normalizeTitle(t) {
  return String(t || "").trim().toLowerCase();
}

// ---------------------------------------------------------------------------
// "User ungrouped" memory (session storage so it survives SW restarts)
// ---------------------------------------------------------------------------

async function getUserUngrouped() {
  const { userUngrouped = {} } = await chrome.storage.session.get("userUngrouped");
  return new Set(Object.keys(userUngrouped).map(Number));
}

async function rememberUserUngrouped(tabId) {
  const { userUngrouped = {} } = await chrome.storage.session.get("userUngrouped");
  userUngrouped[tabId] = Date.now();
  await chrome.storage.session.set({ userUngrouped });
}

async function rememberManyUserUngrouped(tabIds) {
  const { userUngrouped = {} } = await chrome.storage.session.get("userUngrouped");
  for (const id of tabIds) userUngrouped[id] = Date.now();
  await chrome.storage.session.set({ userUngrouped });
}

async function forgetUserUngrouped(tabId) {
  const { userUngrouped = {} } = await chrome.storage.session.get("userUngrouped");
  if (tabId in userUngrouped) {
    delete userUngrouped[tabId];
    await chrome.storage.session.set({ userUngrouped });
  }
}

async function clearUserUngrouped() {
  await chrome.storage.session.set({ userUngrouped: {} });
}
