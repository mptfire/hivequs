import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { gzipSync } from "node:zlib";
import { build } from "vite";

const ROOT = process.cwd();
const DIST = resolve(ROOT, "dist");
const MAX_IIFE_GZIP_BYTES = 30 * 1024;

async function run(): Promise<void> {
  // 1. ESM build with lazy code-splitting for HiveAuth chunk
  await build({
    configFile: false,
    esbuild: {
      jsx: "automatic",
      jsxImportSource: "preact",
      legalComments: "none",
    },
    build: {
      outDir: DIST,
      emptyOutDir: true,
      target: "es2022",
      sourcemap: true,
      lib: {
        entry: resolve(ROOT, "src/index.ts"),
        formats: ["es"],
        fileName: () => "hivequs.es.js",
      },
      rollupOptions: {
        output: {
          chunkFileNames: "hivequs-[name]-[hash].js",
        },
      },
    },
  });

  // 2. Single-file IIFE drop-in build.
  // Safe Terser mode (passes: 2, unsafe: false) — semantics-preserving only;
  // keeps the inlined bundle comfortably under the 25 KB sign-off target and
  // the 30 KB hard ceiling without risky unsafe_* transforms over MD5/bitshift code.
  await build({
    configFile: false,
    esbuild: {
      jsx: "automatic",
      jsxImportSource: "preact",
      legalComments: "none",
    },
    build: {
      outDir: DIST,
      emptyOutDir: false,
      target: "es2022",
      sourcemap: false,
      minify: "terser",
      terserOptions: {
        compress: { passes: 2, toplevel: true },
        mangle: { toplevel: true },
        format: { comments: false },
      },
      lib: {
        entry: resolve(ROOT, "src/index.ts"),
        name: "Hivequs",
        formats: ["iife"],
        fileName: () => "hivequs.iife.js",
      },
      rollupOptions: {
        output: {
          inlineDynamicImports: true,
        },
      },
    },
  });

  // 3. Emit SHA-384 SRI hashes and verify bundle budget
  const manifest: Record<string, { sha384: string; bytes: number; gzipBytes: number }> = {};
  for (const file of readdirSync(DIST)) {
    if (!file.endsWith(".js")) continue;
    const buf = readFileSync(resolve(DIST, file));
    const gzipBytes = gzipSync(buf, { level: 9 }).byteLength;
    const sha384 = `sha384-${createHash("sha384").update(buf).digest("base64")}`;
    manifest[file] = { sha384, bytes: buf.byteLength, gzipBytes };

    if (file === "hivequs.iife.js" && gzipBytes > MAX_IIFE_GZIP_BYTES) {
      throw new Error(
        `Bundle budget exceeded: hivequs.iife.js is ${String(gzipBytes)} B gzipped (limit: ${String(MAX_IIFE_GZIP_BYTES)} B).`
      );
    }
  }

  writeFileSync(resolve(DIST, "sri-hashes.json"), `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
  console.log("Hivequs release artifacts:", manifest);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
