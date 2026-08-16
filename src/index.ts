/**
 * dsh-file-preview — node half.
 *
 * 1. Registers the same final-response file-reference guidance the produced
 *    files row needs (inline-code mentions), under its own section name.
 * 2. Registers the `/preview/file` HTTP route that streams workspace file
 *    content back to the browser half as JSON (text or base64), with a size
 *    cap and cwd containment.
 *
 * The browser half ships via `exports["./client"]`, discovered through the
 * package.json `dsh.client` declaration.
 */
import { promises as fs } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import {
  extname,
  isAbsolute,
  join,
  relative,
  resolve,
} from "node:path";

/** Services required by this node half. */
export const inject = ["webServer", "systemPrompt"];

/** Stable final-response guidance owned by the preview renderer. */
const FILE_REFERENCE_PROMPT =
  "When you successfully create or modify files, mention the primary outputs in your final response. " +
  "To make those and any other changed-file references clickable in Web, format them as Markdown inline " +
  "code using the exact file-tool path, or a basename when unique among the files changed in that turn.";

/** Files above this size are reported but not transferred (client shows a notice). */
const MAX_BYTES = 4 * 1024 * 1024;

interface PreviewError {
  ok: false;
  code: string;
  message: string;
}

interface PreviewPayload {
  ok: true;
  path: string;
  size: number;
  mtimeMs: number;
  mediaType: string;
  /** exactly one of these carries the content */
  text?: string;
  base64?: string;
  tooLarge?: boolean;
}

function sendJson(
  res: ServerResponse,
  status: number,
  value: PreviewError | PreviewPayload,
  headOnly = false
): void {
  const body = JSON.stringify(value);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  });
  if (headOnly) res.end();
  else res.end(body);
}

function fail(res: ServerResponse, status: number, code: string, message: string): void {
  sendJson(res, status, { ok: false, code, message });
}

const TEXT_EXTENSIONS = new Set([
  ".md", ".markdown", ".txt", ".text", ".log",
  ".json", ".jsonc", ".jsonl", ".yaml", ".yml", ".toml", ".ini", ".conf", ".cfg",
  ".csv", ".tsv",
  ".html", ".htm", ".xhtml", ".xml", ".svg",
  ".css", ".scss", ".sass", ".less",
  ".js", ".mjs", ".cjs", ".jsx", ".ts", ".tsx",
  ".py", ".rb", ".go", ".rs", ".java", ".kt", ".c", ".h", ".cpp", ".hpp", ".cs",
  ".sh", ".bat", ".ps1", ".sql", ".php", ".lua", ".r", ".m", ".swift",
  ".vue", ".svelte", ".astro",
  ".gitignore", ".env", ".dockerfile", ".makefile",
]);

const EXTENSION_MEDIA_TYPES: Record<string, string> = {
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
  ".wasm": "application/wasm",
};

function sniffMediaType(buf: Buffer): string | undefined {
  if (buf.length >= 4 && buf[0] === 0x25 && buf[1] === 0x50 && buf[2] === 0x44 && buf[3] === 0x46) {
    return "application/pdf";
  }
  if (buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    return "image/png";
  }
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return "image/jpeg";
  }
  if (
    buf.length >= 6 &&
    (buf.subarray(0, 6).toString("latin1") === "GIF87a" ||
      buf.subarray(0, 6).toString("latin1") === "GIF89a")
  ) {
    return "image/gif";
  }
  if (buf.length >= 12 && buf.subarray(0, 4).toString("latin1") === "RIFF" && buf.subarray(8, 12).toString("latin1") === "WEBP") {
    return "image/webp";
  }
  if (buf.length >= 4 && buf.subarray(0, 4).toString("latin1") === "PK\u0003\u0004") {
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
  return undefined;
}

/** Whether the buffer looks binary (NUL bytes outside a UTF-16 BOM header, or undecodable as UTF-8). */
function looksBinary(buf: Buffer): boolean {
  const head = buf.subarray(0, 8192);
  const isUtf16 = head.length >= 2 && ((head[0] === 0xff && head[1] === 0xfe) || (head[0] === 0xfe && head[1] === 0xff));
  if (!isUtf16 && head.includes(0)) return true;
  const text = buf.toString("utf8");
  let replacement = 0;
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 0xfffd) replacement++;
  return replacement > Math.max(4, text.length * 0.001);
}

function mediaTypeOf(filePath: string, buf: Buffer): string {
  const byExt = EXTENSION_MEDIA_TYPES[extname(filePath).toLowerCase()];
  if (byExt !== undefined) return byExt;
  return sniffMediaType(buf) ?? "application/octet-stream";
}

/**
 * The plugin body. Both contributions own disposers through ctx.effect, so a
 * reload tears the route and the guidance down with the fiber.
 */
export function apply(ctx: {
  webServer: {
    register(route: {
      kind: "exact";
      path: string;
      handler: (req: IncomingMessage, res: ServerResponse) => void | Promise<void>;
    }): () => void;
  };
  systemPrompt: {
    section(section: { name: string; order: number; text: string }): void;
  };
  effect(owner: () => () => void, label?: string): void;
}): void {
  ctx.systemPrompt.section({
    name: "ui:file-preview-references",
    order: 190,
    text: FILE_REFERENCE_PROMPT,
  });

  ctx.effect(
    () =>
      ctx.webServer.register({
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
          const cwd = url.searchParams.get("cwd") ?? undefined;
          if (!raw || raw.length === 0 || raw.length > 4000) {
            fail(res, 400, "missing-path", "a path query parameter is required");
            return;
          }

          // Resolve: absolute path wins; otherwise resolve against the session
          // cwd the browser reported (the same rule the chat view uses).
          let base: string;
          if (isAbsolute(raw)) base = raw;
          else if (cwd !== undefined && isAbsolute(cwd)) base = join(cwd, raw);
          else {
            fail(res, 400, "unresolvable-path", "relative paths require a session cwd");
            return;
          }

          let real: string;
          try {
            real = await fs.realpath(resolve(base));
          } catch {
            fail(res, 404, "not-found", "the file does not exist");
            return;
          }

          // Containment: a reported cwd fences the read to its subtree.
          if (cwd !== undefined && isAbsolute(cwd)) {
            let realCwd: string;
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
              tooLarge: true,
            }, headOnly);
            return;
          }

          let buf: Buffer;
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
            ...(asText ? { text: buf.toString("utf8") } : { base64: buf.toString("base64") }),
          }, headOnly);
        },
      }),
    "file-preview: /preview/file route"
  );
}
