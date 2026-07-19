import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

async function render() {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("test", `${process.pid}-${Date.now()}`);
  const { default: worker } = await import(workerUrl.href);

  return worker.fetch(
    new Request("http://localhost/", { headers: { accept: "text/html" } }),
    { ASSETS: { fetch: async () => new Response("Not found", { status: 404 }) } },
    { waitUntil() {}, passThroughOnException() {} },
  );
}

test("server-renders the LifePilot guardian platform", async () => {
  const response = await render();
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") ?? "", /^text\/html\b/i);

  const html = await response.text();
  assert.match(html, /<title>守護 AI 平台｜LifePilot Care<\/title>/i);
  assert.match(html, /<h1>守護 AI 平台<\/h1>/);
  assert.match(html, /家人的平安，一眼就知道/);
  assert.match(html, /放大文字/);
  assert.match(html, /現在的照護狀況/);
  assert.match(html, /LINE 家人通知/);
  assert.match(html, /最近發生什麼事/);
  assert.match(html, /aria-live="polite"/);
  assert.doesNotMatch(html, /Your site is taking shape|codex-preview|Building your site/);
});

test("preserves care APIs, automatic refresh, and senior-friendly accessibility", async () => {
  const [page, css, layout] = await Promise.all([
    readFile(new URL("../app/page.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/globals.css", import.meta.url), "utf8"),
    readFile(new URL("../app/layout.tsx", import.meta.url), "utf8"),
  ]);

  for (const endpoint of [
    "/api/health", "/api/events", "/api/devices", "/api/line/bindings", "/api/line/binding-codes",
  ]) assert.match(page, new RegExp(endpoint.replaceAll("/", "\\/")));
  assert.match(page, /api\/events\/\$\{encodeURIComponent\(id\)\}\/respond/);
  assert.match(page, /setInterval\(\(\) => void load\(\), 10_000\)/);
  assert.match(page, /localStorage\.setItem\("lifepilot-large-text"/);
  assert.match(page, /aria-pressed=\{largeText\}/);
  assert.match(layout, /title:\s*"守護 AI 平台｜LifePilot Care"/);

  assert.match(css, /html\.largeText/);
  assert.match(css, /min-height:\s*48px/);
  assert.match(css, /focus-visible/);
  assert.match(css, /prefers-reduced-motion:\s*reduce/);
  assert.match(css, /--ink:#18312c/);
});
