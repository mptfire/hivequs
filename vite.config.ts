/// <reference types="vitest/config" />
import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { gzipSync } from "node:zlib";
import { defineConfig, type Plugin } from "vite";

const MAX_IIFE_GZIP_BYTES = 30 * 1024;

function sriAndBudgetPlugin(): Plugin {
  return {
    name: "hivequs-sri-and-budget",
    writeBundle(_options, bundle) {
      const sri: Record<string, { sha384: string; bytes: number; gzipBytes: number }> = {};

      for (const [fileName, output] of Object.entries(bundle)) {
        if (output.type !== "chunk") continue;
        const buf = Buffer.from(output.code, "utf8");
        const gzipBytes = gzipSync(buf, { level: 9 }).byteLength;
        const sha384 = `sha384-${createHash("sha384").update(buf).digest("base64")}`;

        sri[fileName] = { sha384, bytes: buf.byteLength, gzipBytes };

        if (fileName.endsWith(".iife.js") && gzipBytes > MAX_IIFE_GZIP_BYTES) {
          throw new Error(
            `Bundle budget exceeded: ${fileName} is ${gzipBytes} B gzipped (limit: ${MAX_IIFE_GZIP_BYTES} B).`
          );
        }
      }

      writeFileSync(
        resolve(import.meta.dirname, "dist/sri-hashes.json"),
        `${JSON.stringify(sri, null, 2)}\n`,
        "utf8"
      );
    },
  };
}

export default defineConfig({
  esbuild: {
    jsx: "automatic",
    jsxImportSource: "preact",
    legalComments: "none",
  },
  build: {
    target: "es2022",
    sourcemap: true,
    lib: {
      entry: resolve(import.meta.dirname, "src/index.ts"),
      name: "Hivequs",
      formats: ["es", "iife"],
      fileName: (format) => (format === "iife" ? "hivequs.iife.js" : "hivequs.es.js"),
    },
    rollupOptions: {
      output: {
        inlineDynamicImports: false,
      },
    },
  },
  plugins: [sriAndBudgetPlugin()],
  test: {
    environment: "jsdom",
    include: ["test/unit/**/*.test.{ts,tsx}"],
  },
});
