window.__ModuleLoader__.load({
	id: "dsh-file-preview",
	factory: (require) => {
		var module = { exports: {} };
		var exports = module.exports;
		Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(
  // If the importer is in node compatibility mode or this is not an ESM
  // file that has been converted to a CommonJS file using a Babel-
  // compatible transform (i.e. "__esModule" has not been set), then set
  // "default" to the CommonJS "module.exports" for node compatibility.
  isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target,
  mod
));
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// src/client.tsx
var client_exports = {};
__export(client_exports, {
  apply: () => apply,
  inject: () => inject,
  renderMarkdown: () => renderMarkdown
});
module.exports = __toCommonJS(client_exports);
var React = __toESM(require("react"), 1);
var import_client = require("@deepseek-ai/dsh-client-runtime/client");
var busListeners = /* @__PURE__ */ new Set();
var busCurrent = null;
var busAnchor = 0;
function emitBus() {
  for (const listener of [...busListeners]) listener(busCurrent);
}
var previewBus = {
  open(req) {
    busCurrent = { ...req, anchor: ++busAnchor };
    emitBus();
  },
  close() {
    busCurrent = null;
    emitBus();
  },
  subscribe(listener) {
    busListeners.add(listener);
    listener(busCurrent);
    return () => {
      busListeners.delete(listener);
    };
  }
};
function producedPaths(view) {
  if (view == null) return [];
  if (view.card === "diff") return (view.locations ?? []).map((l) => l.path);
  if (view.card === "generic" && view.kind === "edit") {
    return (view.locations ?? []).map((l) => l.path);
  }
  return [];
}
function producedForClosing(data, seq = Number.POSITIVE_INFINITY) {
  if (data === void 0) return [];
  const paths = [];
  const seen = /* @__PURE__ */ new Set();
  for (const produced of data.produced) {
    if (produced.seq > seq || seen.has(produced.path)) continue;
    seen.add(produced.path);
    paths.push(produced.path);
  }
  return paths;
}
function selectProducedFiles(owner) {
  const paths = producedForClosing(owner.turn.data.get("deliverables"), owner.seq);
  return paths.length === 0 ? null : paths;
}
var deliverablesDefinition = {
  kind: "deliverables",
  match(event) {
    if (event.type === "turn/start") {
      return { id: String(event.data.turn), role: "start" };
    }
    if (event.type === "tool/call") {
      return { id: String(event.data.turn), role: "update" };
    }
    if (event.type === "tool/result" && (0, import_client.isAppendSurfaceEvent)(event)) {
      return { id: String(event.data.turn), role: "update" };
    }
    return null;
  },
  start(_context, match) {
    if (match.event.type !== "turn/start") {
      throw new Error("deliverables start requires turn/start");
    }
    return {
      turn: match.event.data.turn,
      calls: /* @__PURE__ */ new Map(),
      produced: []
    };
  },
  update(context, match) {
    if (match.event.type === "tool/call") {
      const calls = new Map(context.state.calls);
      calls.set(String(match.event.data.callId), match.view?.for === "call" ? match.view.view : null);
      return { ...context.state, calls };
    }
    if (match.event.type !== "tool/result") return context.state;
    if (match.event.data.message?.content[0]?.isError === true) return context.state;
    const callId = String(match.event.data.message?.source?.callId);
    const additions = producedPaths(context.state.calls.get(callId) ?? null).map((path) => ({
      seq: match.event.seq,
      path
    }));
    return additions.length === 0 ? context.state : { ...context.state, produced: [...context.state.produced, ...additions] };
  },
  buildLocationData(context, scope) {
    return scope !== "turn" || context.state === void 0 ? null : {
      kind: "turn",
      turn: context.state.turn,
      key: "deliverables",
      value: { produced: context.state.produced }
    };
  }
};
function basename(path) {
  const at = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  return at === -1 ? path : path.slice(at + 1);
}
function onlyPathWithBasename(paths, value) {
  const matches = paths.filter((path) => basename(path) === value);
  return matches.length === 1 ? matches[0] : void 0;
}
function formatSize(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
function dataUrlOf(payload) {
  if (payload.base64 === void 0) return void 0;
  return `data:${payload.mediaType};base64,${payload.base64}`;
}
function escapeHtml(text) {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
function inlineMarkdown(source) {
  let t = escapeHtml(source);
  t = t.replace(/`([^`]+)`/g, "<code>$1</code>");
  t = t.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, '<img alt="$1" src="$2">');
  t = t.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
  t = t.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  t = t.replace(/(^|[^*])\*([^*\n]+)\*/g, "$1<em>$2</em>");
  t = t.replace(/~~([^~]+)~~/g, "<del>$1</del>");
  return t;
}
function splitTableRow(line) {
  let cells = line.split("|");
  if (cells.length > 1 && cells[0].trim() === "") cells = cells.slice(1);
  if (cells.length > 1 && cells[cells.length - 1].trim() === "") cells = cells.slice(0, -1);
  return cells.map((cell) => cell.trim());
}
var SEPARATOR_CELL = /^:?-{3,}:?$/;
function isSeparatorRow(line) {
  const cells = splitTableRow(line);
  return cells.length > 0 && cells.every((cell) => SEPARATOR_CELL.test(cell));
}
function alignmentsOf(line) {
  return splitTableRow(line).map((cell) => {
    const left = cell.startsWith(":");
    const right = cell.endsWith(":");
    if (left && right) return "center";
    if (right) return "right";
    return "left";
  });
}
function renderMarkdown(markdown) {
  const lines = markdown.replace(/\r\n?/g, "\n").split("\n");
  const out = [];
  let para = [];
  const flushPara = () => {
    if (para.length > 0) {
      out.push(`<p>${para.map(inlineMarkdown).join(" ")}</p>`);
      para = [];
    }
  };
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const fence = /^```(.*)$/.exec(line);
    if (fence) {
      flushPara();
      const lang = fence[1].trim();
      const buf = [];
      i++;
      while (i < lines.length && !/^```\s*$/.test(lines[i])) {
        buf.push(lines[i]);
        i++;
      }
      i++;
      const code = escapeHtml(buf.join("\n"));
      out.push(
        lang.length > 0 ? `<pre><code class="lang-${escapeHtml(lang)}">${code}</code></pre>` : `<pre><code>${code}</code></pre>`
      );
      continue;
    }
    if (/^\s*$/.test(line)) {
      flushPara();
      i++;
      continue;
    }
    if (/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(line)) {
      flushPara();
      out.push("<hr>");
      i++;
      continue;
    }
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (heading) {
      flushPara();
      const level = heading[1].length;
      const text = heading[2].replace(/#+\s*$/, "");
      out.push(`<h${level}>${inlineMarkdown(text)}</h${level}>`);
      i++;
      continue;
    }
    if (/^\s*&gt;\s?/.test(line) || /^\s*>\s?/.test(line)) {
      flushPara();
      const buf = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
        buf.push(lines[i].replace(/^\s*>\s?/, ""));
        i++;
      }
      out.push(`<blockquote>${renderMarkdown(buf.join("\n"))}</blockquote>`);
      continue;
    }
    if (line.includes("|") && i + 1 < lines.length && isSeparatorRow(lines[i + 1])) {
      flushPara();
      const header = splitTableRow(line);
      const aligns = alignmentsOf(lines[i + 1]);
      const rows = [];
      i += 2;
      while (i < lines.length && lines[i].includes("|") && !/^\s*$/.test(lines[i])) {
        const cells = splitTableRow(lines[i]);
        if (cells.length === 0) break;
        while (cells.length < header.length) cells.push("");
        rows.push(cells);
        i++;
      }
      const cell = (text, index, tag) => `<${tag} style="text-align:${aligns[index] ?? "left"}">${inlineMarkdown(text)}</${tag}>`;
      const thead = `<thead><tr>${header.map((c, idx) => cell(c, idx, "th")).join("")}</tr></thead>`;
      const tbody = rows.length > 0 ? `<tbody>${rows.map((row) => `<tr>${row.map((c, idx) => cell(c, idx, "td")).join("")}</tr>`).join("")}</tbody>` : "";
      out.push(`<table>${thead}${tbody}</table>`);
      continue;
    }
    const olItem = /^\s*(\d+)[.)]\s+(.*)$/.exec(line);
    const ulItem = /^\s*[-*+]\s+(.*)$/.exec(line);
    if (olItem || ulItem) {
      flushPara();
      const ordered = olItem !== null;
      const itemRe = ordered ? /^\s*(\d+)[.)]\s+(.*)$/ : /^\s*[-*+]\s+(.*)$/;
      const items = [];
      while (i < lines.length && itemRe.test(lines[i])) {
        items.push(lines[i].replace(itemRe, ordered ? "$2" : "$1"));
        i++;
      }
      out.push(
        `<${ordered ? "ol" : "ul"}>${items.map((x) => `<li>${inlineMarkdown(x)}</li>`).join("")}</${ordered ? "ol" : "ul"}>`
      );
      continue;
    }
    para.push(line);
    i++;
  }
  flushPara();
  return out.join("\n");
}
var cssText = `
.fpreview-row{display:grid;grid-template-columns:max-content minmax(0,1fr);align-items:center;gap:6px 8px;margin-top:16px;font-size:14px;line-height:22px}
.fpreview-label{color:var(--dsw-alias-label-tertiary);grid-area:1/1}
.fpreview-chiprow{display:flex;flex-wrap:nowrap;grid-area:1/2;align-items:center;gap:8px;min-width:0;overflow:hidden}
.fpreview-chip{display:inline-flex;align-items:center;gap:5px;text-overflow:ellipsis;white-space:nowrap;background:var(--dsw-alias-interactive-bg-hover);max-width:320px;color:var(--dsw-alias-label-secondary);font:inherit;cursor:pointer;border:none;border-radius:6px;flex:none;margin:0;padding:0 8px;overflow:hidden}
.fpreview-chip:hover{color:var(--dsw-alias-label-primary);text-decoration:underline}
.fpreview-chip:focus-visible{box-shadow:inset 0 0 0 2px var(--dsw-alias-border-l3);outline:none}
.fpreview-chip svg{flex:none;opacity:.8}
.fpreview-more{white-space:nowrap;color:var(--dsw-alias-label-tertiary);flex:none}
.fpreview-panel{position:absolute;top:0;right:0;bottom:0;z-index:30;pointer-events:auto;display:flex;flex-direction:column;background:var(--dsw-alias-bg-base);border-left:1px solid var(--dsw-alias-border-l2);box-shadow:-16px 0 40px rgba(0,0,0,.22);width:min(480px,100%);overflow:hidden}
.fpreview-header{display:flex;align-items:center;gap:10px;padding:8px 12px;border-bottom:1px solid var(--dsw-alias-border-l1);min-width:0}
.fpreview-title{font-size:14px;font-weight:600;color:var(--dsw-alias-label-primary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;flex:none}
.fpreview-path{font-size:12px;color:var(--dsw-alias-label-tertiary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;flex:1;min-width:0;text-align:left}
.fpreview-btn{display:inline-flex;align-items:center;gap:4px;background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-secondary);font:inherit;font-size:13px;cursor:pointer;border:none;border-radius:6px;margin:0;padding:4px 10px;line-height:18px;flex:none}
.fpreview-btn:hover{color:var(--dsw-alias-label-primary)}
.fpreview-btn:focus-visible{box-shadow:inset 0 0 0 2px var(--dsw-alias-border-l3);outline:none}
.fpreview-btn:disabled{opacity:.45;cursor:default}
.fpreview-close{margin-left:auto}
.fpreview-body{flex:1;min-height:0;overflow:auto;background:var(--dsw-alias-bg-base);display:flex;position:relative}
.fpreview-media{margin:auto;max-width:100%;max-height:100%;object-fit:contain}
.fpreview-img{display:block}
.fpreview-frame{flex:1;border:none;background:#fff;width:100%;height:100%}
.fpreview-pre{margin:0;padding:16px;font:14px/1.65 ui-monospace,SFMono-Regular,Consolas,"Liberation Mono",Menlo,monospace;color:var(--dsw-alias-label-primary);white-space:pre;overflow:auto;flex:1}
.fpreview-markdown{padding:16px 20px;font-size:15px;line-height:1.75;color:var(--dsw-alias-label-primary);overflow-wrap:break-word;flex:1;min-width:0}
.fpreview-markdown h1,.fpreview-markdown h2,.fpreview-markdown h3,.fpreview-markdown h4,.fpreview-markdown h5,.fpreview-markdown h6{margin:18px 0 8px;line-height:1.35}
.fpreview-markdown h1{font-size:24px}.fpreview-markdown h2{font-size:20px}.fpreview-markdown h3{font-size:17px}.fpreview-markdown h4,.fpreview-markdown h5,.fpreview-markdown h6{font-size:14px}
.fpreview-markdown p{margin:6px 0}
.fpreview-markdown code{background:var(--dsw-alias-interactive-bg-hover);border-radius:4px;padding:1px 5px;font:13px ui-monospace,SFMono-Regular,Consolas,"Liberation Mono",Menlo,monospace}
.fpreview-markdown pre{background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l1);border-radius:8px;padding:12px;overflow:auto}
.fpreview-markdown pre code{background:none;padding:0}
.fpreview-markdown blockquote{border-left:3px solid var(--dsw-alias-border-l3);margin:8px 0;padding:2px 12px;color:var(--dsw-alias-label-secondary)}
.fpreview-markdown ul,.fpreview-markdown ol{margin:6px 0;padding-left:24px}
.fpreview-markdown a{color:var(--dsw-alias-brand-primary)}
.fpreview-markdown img{max-width:100%}
.fpreview-markdown hr{border:none;border-top:1px solid var(--dsw-alias-border-l1);margin:14px 0}
.fpreview-markdown table{border-collapse:collapse;margin:10px 0;font-size:14px;line-height:1.6;display:block;overflow-x:auto;max-width:100%}
.fpreview-markdown th,.fpreview-markdown td{border:1px solid var(--dsw-alias-border-l1);padding:6px 10px}
.fpreview-markdown th{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary);font-weight:600}
.fpreview-notice{flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;padding:40px;text-align:center;color:var(--dsw-alias-label-secondary);font-size:14px;line-height:1.6}
.fpreview-error{color:var(--dsw-alias-state-error-primary)}
.fpreview-footer{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 12px;border-top:1px solid var(--dsw-alias-border-l1)}
.fpreview-counter{font-size:13px;color:var(--dsw-alias-label-tertiary)}
`;
var CSS_TAG_ID = "dsh-file-preview/styles.css";
function ensureStyles() {
  if (typeof document === "undefined") return;
  if (document.querySelector(`style[data-plugin-css="${CSS_TAG_ID}"]`) !== null) return;
  const tag = document.createElement("style");
  tag.dataset.plugin = "dsh-file-preview";
  tag.dataset.pluginCss = CSS_TAG_ID;
  tag.textContent = cssText;
  document.head.appendChild(tag);
}
var SHOWN_LIMIT = 8;
function EyeIcon() {
  return React.createElement(
    "svg",
    { width: 12, height: 12, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 2, "aria-hidden": true },
    React.createElement("path", { d: "M1 12s4-7 11-7 11 7 11 7-4 7-11 7S1 12 1 12z" }),
    React.createElement("circle", { cx: 12, cy: 12, r: 3 })
  );
}
function ProducedFilesPreview({ matched: paths, openFile, cwdOf, t }) {
  const shown = paths.slice(0, SHOWN_LIMIT);
  const hidden = paths.length - shown.length;
  return React.createElement(
    "div",
    { className: "fpreview-row", "data-produced-files-row": true },
    React.createElement("span", { className: "fpreview-label" }, t("produced.label")),
    React.createElement(
      "div",
      { className: "fpreview-chiprow" },
      shown.map(
        (path, index) => React.createElement(
          "button",
          {
            key: path,
            type: "button",
            className: "fpreview-chip",
            title: path,
            "aria-label": t("produced.preview", { name: path }),
            onClick: () => {
              previewBus.open({
                paths,
                index,
                cwd: cwdOf(),
                openFile
              });
            }
          },
          React.createElement(EyeIcon),
          basename(path)
        )
      ),
      hidden > 0 && React.createElement(
        "span",
        { className: "fpreview-more" },
        hidden === 1 ? t("produced.moreOne") : t("produced.more", { count: String(hidden) })
      )
    )
  );
}
function PreviewPanel({ req, t, onClose }) {
  const [index, setIndex] = React.useState(req.index);
  const [state, setState] = React.useState({ phase: "loading" });
  React.useEffect(() => {
    setIndex(req.index);
  }, [req.anchor, req.index]);
  React.useEffect(() => {
    const controller = new AbortController();
    let cancelled = false;
    setState({ phase: "loading" });
    const rawPath = req.paths[index];
    const abs = (0, import_client.resolveWorkspacePath)(req.cwd, rawPath);
    const params = new URLSearchParams({ path: abs });
    if (req.cwd !== void 0 && req.cwd !== "") params.set("cwd", req.cwd);
    (async () => {
      try {
        const response = await fetch(`/preview/file?${params.toString()}`, {
          signal: controller.signal
        });
        const json = await response.json();
        if (cancelled) return;
        if (json.ok) setState({ phase: "ready", payload: json });
        else setState({ phase: "error", failure: json });
      } catch (error) {
        if (cancelled) return;
        const message = error instanceof Error ? error.message : String(error);
        setState({
          phase: "error",
          failure: { ok: false, code: "network", message }
        });
      }
    })();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [req.anchor, index, req.cwd, req.paths]);
  React.useEffect(() => {
    const onKey = (event) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  const count = req.paths.length;
  const current = req.paths[index];
  const goto = (next) => {
    if (next < 0 || next >= count) return;
    setIndex(next);
  };
  let body;
  if (state.phase === "loading") {
    body = React.createElement(
      "div",
      { className: "fpreview-notice" },
      t("panel.loading")
    );
  } else if (state.phase === "error") {
    const message = state.failure.code === "not-found" ? t("panel.error.notFound") : state.failure.code === "forbidden" ? t("panel.error.forbidden") : state.failure.code === "network" ? t("panel.error.network", { message: state.failure.message }) : t("panel.error.unknown", { message: state.failure.message });
    body = React.createElement(
      "div",
      { className: "fpreview-notice fpreview-error" },
      React.createElement("div", null, message),
      React.createElement(
        "button",
        {
          type: "button",
          className: "fpreview-btn",
          onClick: () => {
            req.openFile(current);
          }
        },
        t("panel.openExternal")
      )
    );
  } else {
    const payload = state.payload;
    if (payload.tooLarge) {
      body = React.createElement(
        "div",
        { className: "fpreview-notice" },
        React.createElement("div", null, t("panel.tooLarge", { size: formatSize(payload.size) })),
        React.createElement(
          "button",
          {
            type: "button",
            className: "fpreview-btn",
            onClick: () => {
              req.openFile(current);
            }
          },
          t("panel.openExternal")
        )
      );
    } else if (payload.mediaType.startsWith("image/")) {
      const src = dataUrlOf(payload);
      body = src === void 0 ? React.createElement("div", { className: "fpreview-notice" }, t("panel.binary")) : React.createElement("img", {
        className: "fpreview-media fpreview-img",
        src,
        alt: basename(payload.path)
      });
    } else if (payload.mediaType.startsWith("audio/")) {
      const src = dataUrlOf(payload);
      body = src === void 0 ? React.createElement("div", { className: "fpreview-notice" }, t("panel.binary")) : React.createElement("audio", { className: "fpreview-media", src, controls: true });
    } else if (payload.mediaType.startsWith("video/")) {
      const src = dataUrlOf(payload);
      body = src === void 0 ? React.createElement("div", { className: "fpreview-notice" }, t("panel.binary")) : React.createElement("video", { className: "fpreview-media", src, controls: true });
    } else if (payload.mediaType === "application/pdf") {
      const src = dataUrlOf(payload);
      body = src === void 0 ? React.createElement("div", { className: "fpreview-notice" }, t("panel.binary")) : React.createElement("iframe", {
        className: "fpreview-frame",
        src,
        title: basename(payload.path)
      });
    } else if (payload.mediaType === "text/html") {
      body = React.createElement("iframe", {
        className: "fpreview-frame",
        srcDoc: payload.text ?? "",
        sandbox: "",
        title: basename(payload.path)
      });
    } else if (payload.mediaType === "text/markdown") {
      body = React.createElement("div", {
        className: "fpreview-markdown",
        dangerouslySetInnerHTML: { __html: renderMarkdown(payload.text ?? "") }
      });
    } else if (payload.mediaType.startsWith("text/") || payload.mediaType === "application/json" || payload.mediaType === "application/xml" || payload.mediaType === "application/x-yaml") {
      body = React.createElement("pre", { className: "fpreview-pre" }, payload.text ?? "");
    } else {
      body = React.createElement(
        "div",
        { className: "fpreview-notice" },
        React.createElement("div", null, t("panel.binary")),
        React.createElement(
          "button",
          {
            type: "button",
            className: "fpreview-btn",
            onClick: () => {
              req.openFile(current);
            }
          },
          t("panel.openExternal")
        )
      );
    }
  }
  return React.createElement(
    "div",
    {
      className: "fpreview-panel",
      role: "region",
      "aria-label": t("panel.title")
    },
    React.createElement(
      "div",
      { className: "fpreview-header" },
      React.createElement("span", { className: "fpreview-title" }, basename(current)),
      React.createElement(
        "span",
        { className: "fpreview-path" },
        state.phase === "ready" ? `${state.payload.path} \xB7 ${formatSize(state.payload.size)}` : current
      ),
      count > 1 && React.createElement(
        "button",
        {
          type: "button",
          className: "fpreview-btn",
          disabled: index === 0,
          onClick: () => goto(index - 1)
        },
        t("panel.prev")
      ),
      count > 1 && React.createElement(
        "button",
        {
          type: "button",
          className: "fpreview-btn",
          disabled: index === count - 1,
          onClick: () => goto(index + 1)
        },
        t("panel.next")
      ),
      React.createElement(
        "button",
        {
          type: "button",
          className: "fpreview-btn",
          onClick: () => {
            req.openFile(current);
          }
        },
        t("panel.openExternal")
      ),
      React.createElement(
        "button",
        {
          type: "button",
          className: "fpreview-btn fpreview-close",
          onClick: onClose
        },
        t("panel.close")
      )
    ),
    React.createElement("div", { className: "fpreview-body" }, body),
    count > 1 && React.createElement(
      "div",
      { className: "fpreview-footer" },
      React.createElement("span", { className: "fpreview-counter" }, t("panel.files", { current: String(index + 1), total: String(count) })),
      React.createElement(
        "span",
        { className: "fpreview-counter" },
        basename(current)
      )
    )
  );
}
function PreviewOverlay({ t }) {
  const [req, setReq] = React.useState(() => busCurrent);
  React.useEffect(() => previewBus.subscribe(setReq), []);
  if (req === null) return null;
  return React.createElement(PreviewPanel, {
    req,
    t,
    onClose: () => previewBus.close()
  });
}
var NS = "file-preview";
var zh = {
  "produced.label": "\u4EA7\u7269",
  "produced.preview": "\u9884\u89C8 {name}",
  "produced.moreOne": "+ 1 \u4E2A\u6587\u4EF6",
  "produced.more": "+ {count} \u4E2A\u6587\u4EF6",
  "panel.title": "\u6587\u4EF6\u9884\u89C8",
  "panel.close": "\u5173\u95ED",
  "panel.openExternal": "\u5728\u5916\u90E8\u6253\u5F00",
  "panel.prev": "\u4E0A\u4E00\u4E2A",
  "panel.next": "\u4E0B\u4E00\u4E2A",
  "panel.files": "{current} / {total}",
  "panel.loading": "\u6B63\u5728\u52A0\u8F7D\u2026",
  "panel.tooLarge": "\u6587\u4EF6\u8FC7\u5927\uFF08{size}\uFF09\uFF0C\u65E0\u6CD5\u5728\u9875\u9762\u5185\u9884\u89C8\u3002",
  "panel.binary": "\u6B64\u6587\u4EF6\u7C7B\u578B\u65E0\u6CD5\u5728\u9875\u9762\u5185\u9884\u89C8\u3002",
  "panel.error.notFound": "\u6587\u4EF6\u4E0D\u5B58\u5728\u6216\u65E0\u6CD5\u8BFB\u53D6\u3002",
  "panel.error.forbidden": "\u6CA1\u6709\u6743\u9650\u8BFB\u53D6\u8BE5\u6587\u4EF6\u3002",
  "panel.error.network": "\u65E0\u6CD5\u52A0\u8F7D\u6587\u4EF6\uFF1A{message}",
  "panel.error.unknown": "\u65E0\u6CD5\u52A0\u8F7D\u6587\u4EF6\uFF1A{message}"
};
var en = {
  "produced.label": "Produced",
  "produced.preview": "Preview {name}",
  "produced.moreOne": "+ 1 file",
  "produced.more": "+ {count} files",
  "panel.title": "File preview",
  "panel.close": "Close",
  "panel.openExternal": "Open externally",
  "panel.prev": "Previous",
  "panel.next": "Next",
  "panel.files": "{current} / {total}",
  "panel.loading": "Loading\u2026",
  "panel.tooLarge": "File too large ({size}) to preview in the page.",
  "panel.binary": "This file type cannot be previewed in the page.",
  "panel.error.notFound": "The file does not exist or cannot be read.",
  "panel.error.forbidden": "No permission to read this file.",
  "panel.error.network": "Could not load the file: {message}",
  "panel.error.unknown": "Could not load the file: {message}"
};
var inject = ["slots", "locale", "conversationEvents", "sessions"];
function apply(ctx) {
  ensureStyles();
  ctx.conversationEvents.register(deliverablesDefinition);
  ctx.effect(
    () => ctx.locale.register(NS, {
      zh,
      en
    }),
    "file-preview: dictionaries"
  );
  ctx.slots.inject(
    "conversation.chat.turnTail",
    () => ctx.slots.register(
      {
        name: "conversation.chat.turnTail",
        select: selectProducedFiles,
        priority: -1,
        locale: NS,
        inject: (sessionId) => ({
          cwdOf: () => ctx.sessions.list.getSnapshot().byId[sessionId]?.cwd
        })
      },
      ProducedFilesPreview
    )
  );
  ctx.slots.inject(
    "shell.overlay",
    () => ctx.slots.register(
      {
        name: "shell.overlay",
        id: "file-preview",
        order: 100,
        locale: NS
      },
      PreviewOverlay
    )
  );
  const t = ctx.locale.bind(NS);
  ctx.provide("chatFileMentions", {
    forClosing(owner) {
      const paths = selectProducedFiles(owner);
      if (paths === null) return void 0;
      return {
        resolve(value) {
          const path = paths.includes(value) ? value : onlyPathWithBasename(paths, value);
          if (path === void 0) return void 0;
          return {
            open: () => {
              previewBus.open({
                paths,
                index: paths.indexOf(path),
                cwd: void 0,
                openFile: owner.openFile
              });
            },
            label: t("produced.preview", { name: path }),
            title: path
          };
        }
      };
    }
  });
}
		return module.exports;
	}
});
