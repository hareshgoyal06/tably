import { test } from "node:test";
import assert from "node:assert/strict";
import {
  registrableDomain,
  groupKeyForUrl,
  titleForKey,
  colorForKey,
  planGroups,
  CHROME_GROUP_COLORS,
} from "../src/grouping/heuristic.js";
import { extractJson, sanitize } from "../src/grouping/llm.js";

test("registrableDomain handles common shapes", () => {
  assert.equal(registrableDomain("www.github.com"), "github.com");
  assert.equal(registrableDomain("a.b.example.co.uk"), "example.co.uk");
  assert.equal(registrableDomain("localhost"), "localhost");
  assert.equal(registrableDomain("127.0.0.1"), "127.0.0.1");
});

test("groupKeyForUrl ignores non-http and excluded domains", () => {
  assert.equal(groupKeyForUrl("chrome://newtab"), null);
  assert.equal(groupKeyForUrl("https://www.reddit.com/r/x"), "reddit.com");
  assert.equal(groupKeyForUrl("https://old.reddit.com/", ["reddit.com"]), null);
  assert.equal(groupKeyForUrl("https://docs.google.com/x"), "docs.google.com");
  assert.equal(groupKeyForUrl("https://mail.google.com/x"), "mail.google.com");
});

test("titleForKey produces friendly names", () => {
  assert.equal(titleForKey("github.com"), "GitHub");
  assert.equal(titleForKey("docs.google.com"), "Google Docs");
  assert.equal(titleForKey("shop.example.co.uk"), "Shop Example");
  assert.equal(titleForKey("someblog.dev"), "Someblog");
});

test("colorForKey is stable and valid", () => {
  const c = colorForKey("github.com");
  assert.equal(c, colorForKey("github.com"));
  assert.ok(CHROME_GROUP_COLORS.includes(c));
});

test("planGroups respects minTabsPerGroup", () => {
  const tabs = [
    { id: 1, url: "https://github.com/a" },
    { id: 2, url: "https://github.com/b" },
    { id: 3, url: "https://news.ycombinator.com/" },
  ];
  const plans = planGroups(tabs, { minTabsPerGroup: 2, excludedDomains: [] });
  assert.equal(plans.length, 1);
  assert.deepEqual(plans[0].tabIds, [1, 2]);
  assert.equal(plans[0].name, "GitHub");
});

test("extractJson tolerates fences and chatter", () => {
  assert.deepEqual(extractJson('Sure!\n```json\n{"groups":[]}\n```'), { groups: [] });
  assert.equal(extractJson("nope"), null);
});

test("sanitize drops unknown ids, duplicates and bad colours", () => {
  const out = sanitize(
    { groups: [{ name: "Work", color: "magenta", tabIds: [1, 1, 99, 2] }, { name: "", tabIds: [3] }] },
    new Set([1, 2, 3]),
    1,
  );
  assert.equal(out.length, 1);
  assert.deepEqual(out[0].tabIds, [1, 2]);
  assert.ok(CHROME_GROUP_COLORS.includes(out[0].color));
});
