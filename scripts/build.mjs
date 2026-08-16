import { build } from "esbuild";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const lib = resolve(root, "lib");
mkdirSync(lib, { recursive: true });

// ── host half: plain ESM for the Node loader ──────────────────────────────
await build({
  entryPoints: [resolve(root, "src/index.ts")],
  outfile: resolve(lib, "index.js"),
  bundle: true,
  format: "esm",
  platform: "node",
  target: "node20",
  packages: "external",
  sourcemap: false,
  logLevel: "info",
});

// ── client half: CJS body wrapped as a window.__ModuleLoader__ entry ──────
const client = await build({
  entryPoints: [resolve(root, "src/client.tsx")],
  bundle: true,
  format: "cjs",
  platform: "browser",
  target: "es2020",
  jsx: "automatic",
  external: [
    "react",
    "react/jsx-runtime",
    "react-dom",
    "@deepseek-ai/dsh-client-runtime/client",
  ],
  write: false,
  sourcemap: false,
  logLevel: "info",
});

const body = client.outputFiles[0].text;
const head =
  'window.__ModuleLoader__.load({\n' +
  '\tid: "dsh-file-preview",\n' +
  "\tfactory: (require) => {\n" +
  "\t\tvar module = { exports: {} };\n" +
  "\t\tvar exports = module.exports;\n" +
  '\t\tObject.defineProperty(exports, Symbol.toStringTag, { value: "Module" });\n';
const tail = "\t\treturn module.exports;\n\t}\n});\n";
writeFileSync(resolve(lib, "client.js"), head + body + tail);
console.log("built lib/index.js and lib/client.js");
