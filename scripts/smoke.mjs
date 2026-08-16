/**
 * Offline smoke test for both plugin halves — run BEFORE installing/restarting
 * the server so a broken bundle can never fail the page boot.
 */
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createRequire } from "node:module";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const require2 = createRequire(import.meta.url);

// ── host half ─────────────────────────────────────────────────────────────
const host = await import(pathToFileURL(resolve(root, "lib/index.js")).href + `?t=${Date.now()}`);
if (typeof host.apply !== "function" || !Array.isArray(host.inject)) {
  throw new Error("host bundle exports malformed");
}

const routes = [];
const sections = [];
let routeDisposer;
const hostCtx = {
  webServer: {
    register(route) {
      routes.push(route);
      return () => {
        routeDisposer = route;
      };
    },
  },
  systemPrompt: { section: (s) => sections.push(s) },
  effect(owner) {
    const dispose = owner();
    if (typeof dispose === "function") dispose();
  },
};
host.apply(hostCtx);
if (routes.length !== 1 || routes[0].path !== "/preview/file") {
  throw new Error(`expected one /preview/file route, got ${JSON.stringify(routes.map((r) => r.path))}`);
}
if (!sections.some((s) => s.name === "ui:file-preview-references" && typeof s.text === "string")) {
  throw new Error("system-prompt section missing");
}

// Exercise the route handler against a real workspace file.
const target = resolve(root, "..", "总.md");
const responses = [];
async function hit(method, query) {
  const req = { method, url: `/preview/file?${query}` };
  let status = 0;
  let body = "";
  const res = {
    writeHead(s) {
      status = s;
    },
    end(data) {
      body = typeof data === "string" ? data : "";
    },
  };
  await routes[0].handler(req, res);
  return { status, json: body ? JSON.parse(body) : undefined };
}

{
  const ok = await hit("GET", `path=${encodeURIComponent(target)}`);
  if (!ok.json?.ok || typeof ok.json?.text !== "string" || ok.json.text.length === 0) {
    throw new Error(`valid file read failed: ${JSON.stringify(ok)}`);
  }
}
{
  const missing = await hit("GET", `path=${encodeURIComponent(resolve(root, "..", "no-such-file.md"))}`);
  if (missing.status !== 404 || missing.json?.ok !== false) throw new Error(`missing file should 404: ${JSON.stringify(missing)}`);
}
{
  const rel = await hit("GET", "path=总.md");
  if (rel.status !== 400) throw new Error(`relative path without cwd should 400: ${JSON.stringify(rel)}`);
}
{
  const escaped = await hit("GET", `path=${encodeURIComponent("C:/Windows/win.ini")}&cwd=${encodeURIComponent(resolve(root, ".."))}`);
  if (escaped.status !== 403) throw new Error(`escape should 403: ${JSON.stringify(escaped)}`);
}
{
  const dir = await hit("GET", `path=${encodeURIComponent(resolve(root, ".."))}`);
  if (dir.status !== 400 || dir.json?.code !== "is-directory") throw new Error(`directory should 400: ${JSON.stringify(dir)}`);
}
console.log("host half: route + containment + reads OK");

// ── client half ───────────────────────────────────────────────────────────
const source = readFileSync(resolve(root, "lib/client.js"), "utf8");
let registered = null;
globalThis.window = {
  __ModuleLoader__: {
    load(entry) {
      registered = entry;
    },
  },
};
// materialize the bundle with a require that stubs the runtime + real react
(0, eval)(source);
if (registered === null || registered.id !== "dsh-file-preview") {
  throw new Error("client bundle did not register under dsh-file-preview");
}
const React = require2("react");
const runtimeStub = {
  isAppendSurfaceEvent: () => true,
  resolveWorkspacePath: (cwd, path) => (cwd && !/^[A-Za-z]:[\\/]/.test(path) ? `${cwd}/${path}` : path),
};
const module_ = { exports: {} };
const exportsOf = registered.factory((spec) => {
  if (spec === "react") return React;
  if (spec === "react/jsx-runtime") return require2("react/jsx-runtime");
  if (spec === "react-dom") return require2("react-dom");
  if (spec === "@deepseek-ai/dsh-client-runtime/client") return runtimeStub;
  throw new Error(`unexpected require: ${spec}`);
});
if (typeof exportsOf.apply !== "function" || !Array.isArray(exportsOf.inject)) {
  throw new Error("client bundle exports malformed");
}

const registrations = [];
const injects = [];
let providedName;
const clientCtx = {
  conversationEvents: { register: (d) => registrations.push(["def", d]) },
  locale: {
    register: (ns, dicts) => registrations.push(["locale", ns, dicts]),
    bind: (ns) => (key, vars) => key + (vars ? " " + JSON.stringify(vars) : ""),
  },
  sessions: { list: { getSnapshot: () => ({ byId: { s1: { cwd: "E:/ws" } } }) } },
  slots: {
    inject(name, factory) {
      injects.push([name, factory]);
      factory();
    },
    register: (options, component) => registrations.push(["slot", options, component]),
  },
  provide: (name, value) => {
    providedName = name;
    registrations.push(["provide", name, value]);
  },
  effect: (owner, label) => registrations.push(["effect", label]),
  get: () => undefined,
};
exportsOf.apply(clientCtx);

const slots = registrations.filter((r) => r[0] === "slot").map((r) => r[1]);
if (!slots.some((s) => s.name === "conversation.chat.turnTail" && typeof s.select === "function" && s.priority === -1)) {
  throw new Error("turnTail chain registration missing/wrong");
}
if (!slots.some((s) => s.name === "shell.overlay")) throw new Error("shell.overlay registration missing");
if (providedName !== "chatFileMentions") throw new Error("chatFileMentions not provided");
if (!registrations.some((r) => r[0] === "def")) throw new Error("conversationEvents definition missing");

// exercise the select + mention resolve + a React render of the row
const turnTail = slots.find((s) => s.name === "conversation.chat.turnTail");
const owner = {
  turn: { data: { get: () => ({ produced: [{ seq: 1, path: "E:/ws/out/report.html" }] }) } },
  seq: 2,
  openFile: () => {},
};
const matched = turnTail.select(owner);
if (!Array.isArray(matched) || matched[0] !== "E:/ws/out/report.html") throw new Error("select produced wrong paths");

const { createElement } = React;
const ReactDOMServer = require2("react-dom/server");
const RowComponent = slots.find((s) => s.name === "conversation.chat.turnTail").component;
// component registrations: find the actual component via registration tuple
const rowReg = registrations.find((r) => r[0] === "slot" && r[1].name === "conversation.chat.turnTail");
const rowHtml = ReactDOMServer.renderToStaticMarkup(
  createElement(rowReg[2], {
    matched,
    openFile: () => {},
    cwdOf: () => "E:/ws",
    t: (k) => k,
  })
);
if (!rowHtml.includes("report.html") || !rowHtml.includes("fpreview-chip")) {
  throw new Error(`row render unexpected: ${rowHtml.slice(0, 200)}`);
}

const mentionService = registrations.find((r) => r[0] === "provide")[2];
const mentions = mentionService.forClosing(owner);
if (mentions === undefined) throw new Error("mention service declined a producing turn");
const resolved = mentions.resolve("report.html");
if (resolved === undefined || typeof resolved.open !== "function") throw new Error("mention did not resolve");

const overlayReg = registrations.find((r) => r[0] === "slot" && r[1].name === "shell.overlay");
if (typeof overlayReg[2] !== "function") throw new Error("overlay component missing");

// open through the mention resolver, then render the overlay occupant: it
// must mount the docked side panel (loading state; effects do not run under
// server rendering, so no fetch is attempted).
resolved.open();
const overlayHtml = ReactDOMServer.renderToStaticMarkup(
  createElement(overlayReg[2], { t: (k) => k })
);
if (!overlayHtml.includes("fpreview-panel") || !overlayHtml.includes("panel.loading")) {
  throw new Error(`overlay panel render unexpected: ${overlayHtml.slice(0, 200)}`);
}

// markdown tables: the renderer is exported and must produce real tables
// with alignment and escaped cell content.
if (typeof exportsOf.renderMarkdown !== "function") throw new Error("renderMarkdown not exported");
const mdTable = exportsOf.renderMarkdown(
  "| 列1 | 列2 |\n| :--- | ---: |\n| a | b |\n| <script>x</script> | c |"
);
if (!mdTable.includes("<table>")) throw new Error(`table not rendered: ${mdTable}`);
if (!mdTable.includes('<th style="text-align:left">')) throw new Error(`left alignment missing: ${mdTable}`);
if (!mdTable.includes('<td style="text-align:right">')) throw new Error(`right alignment missing: ${mdTable}`);
if (mdTable.includes("<script>")) throw new Error("table cells must be escaped");
const mdNoTable = exportsOf.renderMarkdown("a | b\nc | d");
if (mdNoTable.includes("<table>")) throw new Error("pipe text without separator must not become a table");

console.log("client half: registrations, select, row render, mentions, panel render, tables OK");
console.log("smoke test passed");
