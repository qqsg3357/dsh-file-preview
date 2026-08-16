/**
 * dsh-file-preview — browser half.
 *
 * Owns the produced-files surface of the Web chat (the row the shipped
 * deliverables plugin renders is disabled in favor of this one):
 *
 * 1. A `deliverables` conversation-event definition that accumulates each
 *    Turn's successfully produced paths (same vocabulary: mutation tools'
 *    follow-along `locations`).
 * 2. The `conversation.chat.turnTail` chain entry: chips that open the
 *    in-page preview overlay (with the owner's `openFile` kept as the
 *    external-open fallback).
 * 3. The `chatFileMentions` service: closing-prose inline-code references
 *    open the same overlay.
 * 4. A `shell.overlay` occupant hosting the one frame-wide side preview panel.
 *
 * File content comes from the node half's `/preview/file` route.
 */
import * as React from "react";
import {
  isAppendSurfaceEvent,
  resolveWorkspacePath,
} from "@deepseek-ai/dsh-client-runtime/client";

/* ──────────────────────────────────────────────────────────────────────── */
/* Preview bus: module-scoped open/close channel. The overlay occupant is   */
/* the single subscriber that owns panel visibility; every row and mention  */
/* resolver publishes through it. Reset naturally when the bundle reloads.  */
/* ──────────────────────────────────────────────────────────────────────── */

interface PreviewRequest {
  paths: string[];
  index: number;
  cwd?: string;
  openFile: (path: string) => void;
  /** bumped per open() so a re-open of the same file reloads it */
  anchor: number;
}

type BusListener = (req: PreviewRequest | null) => void;

const busListeners = new Set<BusListener>();
let busCurrent: PreviewRequest | null = null;
let busAnchor = 0;

function emitBus(): void {
  for (const listener of [...busListeners]) listener(busCurrent);
}

const previewBus = {
  open(req: Omit<PreviewRequest, "anchor">): void {
    busCurrent = { ...req, anchor: ++busAnchor };
    emitBus();
  },
  close(): void {
    busCurrent = null;
    emitBus();
  },
  subscribe(listener: BusListener): () => void {
    busListeners.add(listener);
    listener(busCurrent);
    return () => {
      busListeners.delete(listener);
    };
  },
};

/* ──────────────────────────────────────────────────────────────────────── */
/* Produced-path accumulation (the `deliverables` turn data)                */
/* ──────────────────────────────────────────────────────────────────────── */

interface ToolView {
  card?: string;
  kind?: string;
  locations?: Array<{ path: string }>;
}

function producedPaths(view: ToolView | null | undefined): string[] {
  if (view == null) return [];
  if (view.card === "diff") return (view.locations ?? []).map((l) => l.path);
  if (view.card === "generic" && view.kind === "edit") {
    return (view.locations ?? []).map((l) => l.path);
  }
  return [];
}

interface DeliverablesData {
  produced: Array<{ seq: number; path: string }>;
}

function producedForClosing(
  data: DeliverablesData | undefined,
  seq = Number.POSITIVE_INFINITY
): string[] {
  if (data === undefined) return [];
  const paths: string[] = [];
  const seen = new Set<string>();
  for (const produced of data.produced) {
    if (produced.seq > seq || seen.has(produced.path)) continue;
    seen.add(produced.path);
    paths.push(produced.path);
  }
  return paths;
}

interface TurnTailOwner {
  turn: { data: { get(key: string): DeliverablesData | undefined } };
  seq: number;
  openFile: (path: string) => void;
}

function selectProducedFiles(owner: TurnTailOwner): string[] | null {
  const paths = producedForClosing(owner.turn.data.get("deliverables"), owner.seq);
  return paths.length === 0 ? null : paths;
}

const deliverablesDefinition = {
  kind: "deliverables",
  match(event: { type: string; data: { turn: unknown; callId?: unknown } }) {
    if (event.type === "turn/start") {
      return { id: String(event.data.turn), role: "start" };
    }
    if (event.type === "tool/call") {
      return { id: String(event.data.turn), role: "update" };
    }
    if (event.type === "tool/result" && isAppendSurfaceEvent(event as never)) {
      return { id: String(event.data.turn), role: "update" };
    }
    return null;
  },
  start(_context: unknown, match: { event: { type: string; data: { turn: unknown } } }) {
    if (match.event.type !== "turn/start") {
      throw new Error("deliverables start requires turn/start");
    }
    return {
      turn: match.event.data.turn,
      calls: new Map<string, ToolView | null>(),
      produced: [] as Array<{ seq: number; path: string }>,
    };
  },
  update(
    context: { state: { turn: unknown; calls: Map<string, ToolView | null>; produced: Array<{ seq: number; path: string }> } },
    match: {
      event: { type: string; seq: number; data: { callId?: unknown; message?: { source?: { callId?: unknown }; content: Array<{ isError?: boolean }> } } };
      view?: { for?: string; view: ToolView | null };
    }
  ) {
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
      path,
    }));
    return additions.length === 0
      ? context.state
      : { ...context.state, produced: [...context.state.produced, ...additions] };
  },
  buildLocationData(
    context: { state?: DeliverablesData & { turn: unknown } },
    scope: string
  ) {
    return scope !== "turn" || context.state === undefined
      ? null
      : {
          kind: "turn",
          turn: context.state.turn,
          key: "deliverables",
          value: { produced: context.state.produced },
        };
  },
};

/* ──────────────────────────────────────────────────────────────────────── */
/* Small helpers                                                           */
/* ──────────────────────────────────────────────────────────────────────── */

function basename(path: string): string {
  const at = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  return at === -1 ? path : path.slice(at + 1);
}

function onlyPathWithBasename(paths: string[], value: string): string | undefined {
  const matches = paths.filter((path) => basename(path) === value);
  return matches.length === 1 ? matches[0] : undefined;
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

interface PreviewPayload {
  ok: true;
  path: string;
  size: number;
  mtimeMs: number;
  mediaType: string;
  text?: string;
  base64?: string;
  tooLarge?: boolean;
}

interface PreviewFailure {
  ok: false;
  code: string;
  message: string;
}

function dataUrlOf(payload: PreviewPayload): string | undefined {
  if (payload.base64 === undefined) return undefined;
  return `data:${payload.mediaType};base64,${payload.base64}`;
}

/* ──────────────────────────────────────────────────────────────────────── */
/* Safe markdown renderer (escape-first, no raw HTML passthrough)          */
/* ──────────────────────────────────────────────────────────────────────── */

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function inlineMarkdown(source: string): string {
  let t = escapeHtml(source);
  t = t.replace(/`([^`]+)`/g, "<code>$1</code>");
  t = t.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, '<img alt="$1" src="$2">');
  t = t.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
  t = t.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  t = t.replace(/(^|[^*])\*([^*\n]+)\*/g, "$1<em>$2</em>");
  t = t.replace(/~~([^~]+)~~/g, "<del>$1</del>");
  return t;
}

/** Split one pipe-table row into trimmed cells, dropping the empty cells a leading/trailing pipe creates. */
function splitTableRow(line: string): string[] {
  let cells = line.split("|");
  if (cells.length > 1 && cells[0].trim() === "") cells = cells.slice(1);
  if (cells.length > 1 && cells[cells.length - 1].trim() === "") cells = cells.slice(0, -1);
  return cells.map((cell) => cell.trim());
}

const SEPARATOR_CELL = /^:?-{3,}:?$/;

/** A separator row: at least one cell, every cell only dashes plus optional alignment colons. */
function isSeparatorRow(line: string): boolean {
  const cells = splitTableRow(line);
  return cells.length > 0 && cells.every((cell) => SEPARATOR_CELL.test(cell));
}

type CellAlign = "left" | "center" | "right";

function alignmentsOf(line: string): CellAlign[] {
  return splitTableRow(line).map((cell) => {
    const left = cell.startsWith(":");
    const right = cell.endsWith(":");
    if (left && right) return "center";
    if (right) return "right";
    return "left";
  });
}

export function renderMarkdown(markdown: string): string {
  const lines = markdown.replace(/\r\n?/g, "\n").split("\n");
  const out: string[] = [];
  let para: string[] = [];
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
      const buf: string[] = [];
      i++;
      while (i < lines.length && !/^```\s*$/.test(lines[i])) {
        buf.push(lines[i]);
        i++;
      }
      i++;
      const code = escapeHtml(buf.join("\n"));
      out.push(
        lang.length > 0
          ? `<pre><code class="lang-${escapeHtml(lang)}">${code}</code></pre>`
          : `<pre><code>${code}</code></pre>`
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
      const buf: string[] = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
        buf.push(lines[i].replace(/^\s*>\s?/, ""));
        i++;
      }
      out.push(`<blockquote>${renderMarkdown(buf.join("\n"))}</blockquote>`);
      continue;
    }
    // GFM pipe table: a header line whose next line is a separator row.
    if (line.includes("|") && i + 1 < lines.length && isSeparatorRow(lines[i + 1])) {
      flushPara();
      const header = splitTableRow(line);
      const aligns = alignmentsOf(lines[i + 1]);
      const rows: string[][] = [];
      i += 2;
      while (i < lines.length && lines[i].includes("|") && !/^\s*$/.test(lines[i])) {
        const cells = splitTableRow(lines[i]);
        if (cells.length === 0) break;
        while (cells.length < header.length) cells.push("");
        rows.push(cells);
        i++;
      }
      const cell = (text: string, index: number, tag: "th" | "td") =>
        `<${tag} style="text-align:${aligns[index] ?? "left"}">${inlineMarkdown(text)}</${tag}>`;
      const thead = `<thead><tr>${header.map((c, idx) => cell(c, idx, "th")).join("")}</tr></thead>`;
      const tbody =
        rows.length > 0
          ? `<tbody>${rows.map((row) => `<tr>${row.map((c, idx) => cell(c, idx, "td")).join("")}</tr>`).join("")}</tbody>`
          : "";
      out.push(`<table>${thead}${tbody}</table>`);
      continue;
    }
    const olItem = /^\s*(\d+)[.)]\s+(.*)$/.exec(line);
    const ulItem = /^\s*[-*+]\s+(.*)$/.exec(line);
    if (olItem || ulItem) {
      flushPara();
      const ordered = olItem !== null;
      const itemRe = ordered ? /^\s*(\d+)[.)]\s+(.*)$/ : /^\s*[-*+]\s+(.*)$/;
      const items: string[] = [];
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

/* ──────────────────────────────────────────────────────────────────────── */
/* Styles (owned by this plugin; removed by HMR via data-plugin)           */
/* ──────────────────────────────────────────────────────────────────────── */

const cssText = `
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

const CSS_TAG_ID = "dsh-file-preview/styles.css";

function ensureStyles(): void {
  if (typeof document === "undefined") return;
  if (document.querySelector(`style[data-plugin-css="${CSS_TAG_ID}"]`) !== null) return;
  const tag = document.createElement("style");
  tag.dataset.plugin = "dsh-file-preview";
  tag.dataset.pluginCss = CSS_TAG_ID;
  tag.textContent = cssText;
  document.head.appendChild(tag);
}

/* ──────────────────────────────────────────────────────────────────────── */
/* Produced-files row (turnTail chain entry)                               */
/* ──────────────────────────────────────────────────────────────────────── */

const SHOWN_LIMIT = 8;

function EyeIcon(): React.JSX.Element {
  return React.createElement(
    "svg",
    { width: 12, height: 12, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 2, "aria-hidden": true },
    React.createElement("path", { d: "M1 12s4-7 11-7 11 7 11 7-4 7-11 7S1 12 1 12z" }),
    React.createElement("circle", { cx: 12, cy: 12, r: 3 })
  );
}

interface RowProps {
  matched: string[];
  openFile: (path: string) => void;
  cwdOf: () => string | undefined;
  t: (key: string, vars?: Record<string, string>) => string;
}

function ProducedFilesPreview({ matched: paths, openFile, cwdOf, t }: RowProps): React.JSX.Element {
  const shown = paths.slice(0, SHOWN_LIMIT);
  const hidden = paths.length - shown.length;
  return React.createElement(
    "div",
    { className: "fpreview-row", "data-produced-files-row": true },
    React.createElement("span", { className: "fpreview-label" }, t("produced.label")),
    React.createElement(
      "div",
      { className: "fpreview-chiprow" },
      shown.map((path, index) =>
        React.createElement(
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
                openFile,
              });
            },
          },
          React.createElement(EyeIcon),
          basename(path)
        )
      ),
      hidden > 0 &&
        React.createElement(
          "span",
          { className: "fpreview-more" },
          hidden === 1 ? t("produced.moreOne") : t("produced.more", { count: String(hidden) })
        )
    )
  );
}

/* ──────────────────────────────────────────────────────────────────────── */
/* Preview overlay occupant (shell.overlay)                                */
/* ──────────────────────────────────────────────────────────────────────── */

type PanelPhase =
  | { phase: "loading" }
  | { phase: "ready"; payload: PreviewPayload }
  | { phase: "error"; failure: PreviewFailure };

interface PanelProps {
  req: PreviewRequest;
  t: (key: string, vars?: Record<string, string>) => string;
  onClose: () => void;
}

function PreviewPanel({ req, t, onClose }: PanelProps): React.JSX.Element {
  const [index, setIndex] = React.useState(req.index);
  const [state, setState] = React.useState<PanelPhase>({ phase: "loading" });

  React.useEffect(() => {
    setIndex(req.index);
  }, [req.anchor, req.index]);

  React.useEffect(() => {
    const controller = new AbortController();
    let cancelled = false;
    setState({ phase: "loading" });
    const rawPath = req.paths[index];
    const abs = resolveWorkspacePath(req.cwd, rawPath);
    const params = new URLSearchParams({ path: abs });
    if (req.cwd !== undefined && req.cwd !== "") params.set("cwd", req.cwd);
    (async () => {
      try {
        const response = await fetch(`/preview/file?${params.toString()}`, {
          signal: controller.signal,
        });
        const json = (await response.json()) as PreviewPayload | PreviewFailure;
        if (cancelled) return;
        if (json.ok) setState({ phase: "ready", payload: json });
        else setState({ phase: "error", failure: json });
      } catch (error) {
        if (cancelled) return;
        const message = error instanceof Error ? error.message : String(error);
        setState({
          phase: "error",
          failure: { ok: false, code: "network", message },
        });
      }
    })();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [req.anchor, index, req.cwd, req.paths]);

  React.useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const count = req.paths.length;
  const current = req.paths[index];

  const goto = (next: number) => {
    if (next < 0 || next >= count) return;
    setIndex(next);
  };

  let body: React.JSX.Element;
  if (state.phase === "loading") {
    body = React.createElement(
      "div",
      { className: "fpreview-notice" },
      t("panel.loading")
    );
  } else if (state.phase === "error") {
    const message =
      state.failure.code === "not-found"
        ? t("panel.error.notFound")
        : state.failure.code === "forbidden"
          ? t("panel.error.forbidden")
          : state.failure.code === "network"
            ? t("panel.error.network", { message: state.failure.message })
            : t("panel.error.unknown", { message: state.failure.message });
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
          },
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
            },
          },
          t("panel.openExternal")
        )
      );
    } else if (payload.mediaType.startsWith("image/")) {
      const src = dataUrlOf(payload);
      body =
        src === undefined
          ? React.createElement("div", { className: "fpreview-notice" }, t("panel.binary"))
          : React.createElement("img", {
              className: "fpreview-media fpreview-img",
              src,
              alt: basename(payload.path),
            });
    } else if (payload.mediaType.startsWith("audio/")) {
      const src = dataUrlOf(payload);
      body =
        src === undefined
          ? React.createElement("div", { className: "fpreview-notice" }, t("panel.binary"))
          : React.createElement("audio", { className: "fpreview-media", src, controls: true });
    } else if (payload.mediaType.startsWith("video/")) {
      const src = dataUrlOf(payload);
      body =
        src === undefined
          ? React.createElement("div", { className: "fpreview-notice" }, t("panel.binary"))
          : React.createElement("video", { className: "fpreview-media", src, controls: true });
    } else if (payload.mediaType === "application/pdf") {
      const src = dataUrlOf(payload);
      body =
        src === undefined
          ? React.createElement("div", { className: "fpreview-notice" }, t("panel.binary"))
          : React.createElement("iframe", {
              className: "fpreview-frame",
              src,
              title: basename(payload.path),
            });
    } else if (payload.mediaType === "text/html") {
      body = React.createElement("iframe", {
        className: "fpreview-frame",
        srcDoc: payload.text ?? "",
        sandbox: "",
        title: basename(payload.path),
      });
    } else if (payload.mediaType === "text/markdown") {
      body = React.createElement("div", {
        className: "fpreview-markdown",
        dangerouslySetInnerHTML: { __html: renderMarkdown(payload.text ?? "") },
      });
    } else if (
      payload.mediaType.startsWith("text/") ||
      payload.mediaType === "application/json" ||
      payload.mediaType === "application/xml" ||
      payload.mediaType === "application/x-yaml"
    ) {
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
            },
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
      "aria-label": t("panel.title"),
    },
    React.createElement(
      "div",
      { className: "fpreview-header" },
      React.createElement("span", { className: "fpreview-title" }, basename(current)),
      React.createElement(
        "span",
        { className: "fpreview-path" },
        state.phase === "ready" ? `${state.payload.path} · ${formatSize(state.payload.size)}` : current
      ),
      count > 1 &&
        React.createElement(
          "button",
          {
            type: "button",
            className: "fpreview-btn",
            disabled: index === 0,
            onClick: () => goto(index - 1),
          },
          t("panel.prev")
        ),
      count > 1 &&
        React.createElement(
          "button",
          {
            type: "button",
            className: "fpreview-btn",
            disabled: index === count - 1,
            onClick: () => goto(index + 1),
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
          },
        },
        t("panel.openExternal")
      ),
      React.createElement(
        "button",
        {
          type: "button",
          className: "fpreview-btn fpreview-close",
          onClick: onClose,
        },
        t("panel.close")
      )
    ),
    React.createElement("div", { className: "fpreview-body" }, body),
    count > 1 &&
      React.createElement(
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

interface OverlayProps {
  t: (key: string, vars?: Record<string, string>) => string;
}

function PreviewOverlay({ t }: OverlayProps): React.JSX.Element | null {
  const [req, setReq] = React.useState<PreviewRequest | null>(() => busCurrent);
  React.useEffect(() => previewBus.subscribe(setReq), []);
  if (req === null) return null;
  return React.createElement(PreviewPanel, {
    req,
    t,
    onClose: () => previewBus.close(),
  });
}

/* ──────────────────────────────────────────────────────────────────────── */
/* Locales                                                                 */
/* ──────────────────────────────────────────────────────────────────────── */

const NS = "file-preview";

const zh = {
  "produced.label": "产物",
  "produced.preview": "预览 {name}",
  "produced.moreOne": "+ 1 个文件",
  "produced.more": "+ {count} 个文件",
  "panel.title": "文件预览",
  "panel.close": "关闭",
  "panel.openExternal": "在外部打开",
  "panel.prev": "上一个",
  "panel.next": "下一个",
  "panel.files": "{current} / {total}",
  "panel.loading": "正在加载…",
  "panel.tooLarge": "文件过大（{size}），无法在页面内预览。",
  "panel.binary": "此文件类型无法在页面内预览。",
  "panel.error.notFound": "文件不存在或无法读取。",
  "panel.error.forbidden": "没有权限读取该文件。",
  "panel.error.network": "无法加载文件：{message}",
  "panel.error.unknown": "无法加载文件：{message}",
};

const en = {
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
  "panel.loading": "Loading…",
  "panel.tooLarge": "File too large ({size}) to preview in the page.",
  "panel.binary": "This file type cannot be previewed in the page.",
  "panel.error.notFound": "The file does not exist or cannot be read.",
  "panel.error.forbidden": "No permission to read this file.",
  "panel.error.network": "Could not load the file: {message}",
  "panel.error.unknown": "Could not load the file: {message}",
};

/* ──────────────────────────────────────────────────────────────────────── */
/* Plugin body                                                             */
/* ──────────────────────────────────────────────────────────────────────── */

export const inject = ["slots", "locale", "conversationEvents", "sessions"];

interface ClientContext {
  conversationEvents: { register(definition: unknown): void };
  locale: {
    register(namespace: string, dictionaries: { zh: Record<string, string>; en: Record<string, string> }): void;
    bind(namespace: string): (key: string, vars?: Record<string, string>) => string;
  };
  sessions: {
    list: { getSnapshot(): { byId: Record<string, { cwd?: string } | undefined> } };
  };
  slots: {
    inject(name: string, factory: () => void): void;
    register(options: Record<string, unknown>, component: unknown): void;
  };
  provide(name: string, value: unknown): void;
  effect(owner: () => void, label?: string): void;
  get(name: string): unknown;
}

export function apply(ctx: ClientContext): void {
  ensureStyles();
  ctx.conversationEvents.register(deliverablesDefinition);

  ctx.effect(
    () =>
      ctx.locale.register(NS, {
        zh,
        en,
      }),
    "file-preview: dictionaries"
  );

  // The produced-files row: elected before any same-surface entry.
  ctx.slots.inject("conversation.chat.turnTail", () =>
    ctx.slots.register(
      {
        name: "conversation.chat.turnTail",
        select: selectProducedFiles,
        priority: -1,
        locale: NS,
        inject: (sessionId: string) => ({
          cwdOf: () => ctx.sessions.list.getSnapshot().byId[sessionId]?.cwd,
        }),
      },
      ProducedFilesPreview
    )
  );

  // The one frame-wide side preview panel.
  ctx.slots.inject("shell.overlay", () =>
    ctx.slots.register(
      {
        name: "shell.overlay",
        id: "file-preview",
        order: 100,
        locale: NS,
      },
      PreviewOverlay
    )
  );

  // Closing-prose inline-code mentions open the same overlay.
  const t = ctx.locale.bind(NS);
  ctx.provide("chatFileMentions", {
    forClosing(owner: TurnTailOwner) {
      const paths = selectProducedFiles(owner);
      if (paths === null) return undefined;
      return {
        resolve(value: string) {
          const path = paths.includes(value) ? value : onlyPathWithBasename(paths, value);
          if (path === undefined) return undefined;
          return {
            open: () => {
              previewBus.open({
                paths,
                index: paths.indexOf(path),
                cwd: undefined,
                openFile: owner.openFile,
              });
            },
            label: t("produced.preview", { name: path }),
            title: path,
          };
        },
      };
    },
  });
}
