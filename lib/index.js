// src/index.ts
import { promises as fs } from "node:fs";
import {
  extname,
  isAbsolute,
  join,
  relative,
  resolve
} from "node:path";
var inject = ["webServer", "systemPrompt"];
var FILE_REFERENCE_PROMPT = "When you successfully create or modify files, mention the primary outputs in your final response. To make those and any other changed-file references clickable in Web, format them as Markdown inline code using the exact file-tool path, or a basename when unique among the files changed in that turn.";
var MAX_BYTES = 4 * 1024 * 1024;
function sendJson(res, status, value, headOnly = false) {
  const body = JSON.stringify(value);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store"
  });
  if (headOnly) res.end();
  else res.end(body);
}
function fail(res, status, code, message) {
  sendJson(res, status, { ok: false, code, message });
}
var TEXT_EXTENSIONS = /* @__PURE__ */ new Set([
  ".md",
  ".markdown",
  ".txt",
  ".text",
  ".log",
  ".json",
  ".jsonc",
  ".jsonl",
  ".yaml",
  ".yml",
  ".toml",
  ".ini",
  ".conf",
  ".cfg",
  ".csv",
  ".tsv",
  ".html",
  ".htm",
  ".xhtml",
  ".xml",
  ".svg",
  ".css",
  ".scss",
  ".sass",
  ".less",
  ".js",
  ".mjs",
  ".cjs",
  ".jsx",
  ".ts",
  ".tsx",
  ".py",
  ".rb",
  ".go",
  ".rs",
  ".java",
  ".kt",
  ".c",
  ".h",
  ".cpp",
  ".hpp",
  ".cs",
  ".sh",
  ".bat",
  ".ps1",
  ".sql",
  ".php",
  ".lua",
  ".r",
  ".m",
  ".swift",
  ".vue",
  ".svelte",
  ".astro",
  ".gitignore",
  ".env",
  ".dockerfile",
  ".makefile"
]);
var EXTENSION_MEDIA_TYPES = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".bmp": "image/bmp",
  ".ico": "image/x-icon",
  ".svg": "image/svg+xml",
  ".pdf": "application/pdf",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".ogg": "audio/ogg",
  ".oga": "audio/ogg",
  ".m4a": "audio/mp4",
  ".flac": "audio/flac",
  ".mp4": "video/mp4",
  ".m4v": "video/mp4",
  ".webm": "video/webm",
  ".mov": "video/quicktime",
  ".html": "text/html",
  ".htm": "text/html",
  ".md": "text/markdown",
  ".markdown": "text/markdown",
  ".json": "application/json",
  ".csv": "text/csv",
  ".tsv": "text/tab-separated-values",
  ".xml": "application/xml",
  ".css": "text/css",
  ".js": "text/javascript",
  ".mjs": "text/javascript",
  ".cjs": "text/javascript",
  ".zip": "application/zip",
  ".gz": "application/gzip",
  ".7z": "application/x-7z-compressed",
  ".rar": "application/vnd.rar",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
  ".wasm": "application/wasm"
};
function sniffMediaType(buf) {
  if (buf.length >= 4 && buf[0] === 37 && buf[1] === 80 && buf[2] === 68 && buf[3] === 70) {
    return "application/pdf";
  }
  if (buf.length >= 8 && buf[0] === 137 && buf[1] === 80 && buf[2] === 78 && buf[3] === 71) {
    return "image/png";
  }
  if (buf.length >= 3 && buf[0] === 255 && buf[1] === 216 && buf[2] === 255) {
    return "image/jpeg";
  }
  if (buf.length >= 6 && (buf.subarray(0, 6).toString("latin1") === "GIF87a" || buf.subarray(0, 6).toString("latin1") === "GIF89a")) {
    return "image/gif";
  }
  if (buf.length >= 12 && buf.subarray(0, 4).toString("latin1") === "RIFF" && buf.subarray(8, 12).toString("latin1") === "WEBP") {
    return "image/webp";
  }
  if (buf.length >= 4 && buf.subarray(0, 4).toString("latin1") === "PK") {
    return "application/zip";
  }
  if (buf.length >= 3 && buf.subarray(0, 3).toString("latin1") === "ID3") {
    return "audio/mpeg";
  }
  if (buf.length >= 12 && buf.subarray(4, 8).toString("latin1") === "ftyp") {
    return "video/mp4";
  }
  if (buf.length >= 4 && buf.subarray(0, 4).toString("latin1") === "OggS") {
    return "audio/ogg";
  }
  return void 0;
}
function looksBinary(buf) {
  const head = buf.subarray(0, 8192);
  const isUtf16 = head.length >= 2 && (head[0] === 255 && head[1] === 254 || head[0] === 254 && head[1] === 255);
  if (!isUtf16 && head.includes(0)) return true;
  const text = buf.toString("utf8");
  let replacement = 0;
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 65533) replacement++;
  return replacement > Math.max(4, text.length * 1e-3);
}
function mediaTypeOf(filePath, buf) {
  const byExt = EXTENSION_MEDIA_TYPES[extname(filePath).toLowerCase()];
  if (byExt !== void 0) return byExt;
  return sniffMediaType(buf) ?? "application/octet-stream";
}
function apply(ctx) {
  ctx.systemPrompt.section({
    name: "ui:file-preview-references",
    order: 190,
    text: FILE_REFERENCE_PROMPT
  });
  ctx.effect(
    () => ctx.webServer.register({
      kind: "exact",
      path: "/preview/file",
      handler: async (req, res) => {
        const headOnly = req.method === "HEAD";
        if (req.method !== "GET" && !headOnly) {
          fail(res, 405, "method", "only GET is supported");
          return;
        }
        const url = new URL(req.url ?? "/", "http://localhost");
        const raw = url.searchParams.get("path");
        const cwd = url.searchParams.get("cwd") ?? void 0;
        if (!raw || raw.length === 0 || raw.length > 4e3) {
          fail(res, 400, "missing-path", "a path query parameter is required");
          return;
        }
        let base;
        if (isAbsolute(raw)) base = raw;
        else if (cwd !== void 0 && isAbsolute(cwd)) base = join(cwd, raw);
        else {
          fail(res, 400, "unresolvable-path", "relative paths require a session cwd");
          return;
        }
        let real;
        try {
          real = await fs.realpath(resolve(base));
        } catch {
          fail(res, 404, "not-found", "the file does not exist");
          return;
        }
        if (cwd !== void 0 && isAbsolute(cwd)) {
          let realCwd;
          try {
            realCwd = await fs.realpath(cwd);
          } catch {
            fail(res, 400, "bad-cwd", "the session cwd does not exist");
            return;
          }
          const rel = relative(realCwd, real);
          if (rel.startsWith("..") || isAbsolute(rel)) {
            fail(res, 403, "forbidden", "the file lies outside the session workspace");
            return;
          }
        }
        let stat;
        try {
          stat = await fs.stat(real);
        } catch {
          fail(res, 404, "not-found", "the file does not exist");
          return;
        }
        if (stat.isDirectory()) {
          fail(res, 400, "is-directory", "directories cannot be previewed");
          return;
        }
        if (stat.size > MAX_BYTES) {
          sendJson(res, 200, {
            ok: true,
            path: real,
            size: stat.size,
            mtimeMs: stat.mtimeMs,
            mediaType: mediaTypeOf(real, Buffer.alloc(0)),
            tooLarge: true
          }, headOnly);
          return;
        }
        let buf;
        try {
          buf = await fs.readFile(real);
        } catch {
          fail(res, 500, "read-failed", "the file could not be read");
          return;
        }
        const mediaType = mediaTypeOf(real, buf);
        const isTextExt = TEXT_EXTENSIONS.has(extname(real).toLowerCase());
        const asText = isTextExt || !looksBinary(buf);
        sendJson(res, 200, {
          ok: true,
          path: real,
          size: stat.size,
          mtimeMs: stat.mtimeMs,
          mediaType,
          ...asText ? { text: buf.toString("utf8") } : { base64: buf.toString("base64") }
        }, headOnly);
      }
    }),
    "file-preview: /preview/file route"
  );
}
export {
  apply,
  inject
};
