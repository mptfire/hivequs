import js from "@eslint/js";
import tseslint from "typescript-eslint";

export default tseslint.config(
  js.configs.recommended,
  ...tseslint.configs.strictTypeChecked,
  {
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      "no-eval": "error",
      "no-implied-eval": "error",
      "no-new-func": "error",
      "no-script-url": "error",
      // Allow numeric/boolean interpolations; objects/arrays remain banned.
      "@typescript-eslint/restrict-template-expressions": [
        "error",
        { allowNumber: true, allowBoolean: true },
      ],
      // Arrow-shorthand void returns (e.g. setTimeout(() => controller.abort())) are idiomatic.
      "@typescript-eslint/no-confusing-void-expression": [
        "error",
        { ignoreArrowShorthand: true },
      ],
      // Senior-dev wallet wire contract uses `void | Promise<unknown>` unions by design.
      "@typescript-eslint/no-invalid-void-type": "off",
      // HiveRpcClient.call<T> is intentionally generic for typed RPC call sites.
      "@typescript-eslint/no-unnecessary-type-parameters": "off",
      // Underscore-prefixed placeholders (e.g. constructor(_url)) are convention.
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_" },
      ],
      "no-restricted-properties": [
        "error",
        {
          property: "innerHTML",
          message: "innerHTML is banned in Hivequs. Build Preact VNodes or DOM Text nodes instead.",
        },
        {
          property: "outerHTML",
          message: "outerHTML is banned in Hivequs.",
        },
        {
          property: "insertAdjacentHTML",
          message: "insertAdjacentHTML is banned in Hivequs.",
        },
        {
          object: "document",
          property: "write",
          message: "document.write is banned in Hivequs.",
        },
        {
          object: "document",
          property: "writeln",
          message: "document.writeln is banned in Hivequs.",
        },
      ],
      "no-restricted-syntax": [
        "error",
        {
          selector: "JSXAttribute[name.name='dangerouslySetInnerHTML']",
          message: "dangerouslySetInnerHTML is strictly forbidden in Hivequs.",
        },
        {
          selector: "Identifier[name='dangerouslySetInnerHTML']",
          message: "dangerouslySetInnerHTML is strictly forbidden in Hivequs.",
        },
      ],
    },
  },
  {
    // Standard custom-elements upgrade pattern: createElement returns the base
    // type until the definition upgrades the element.
    files: ["src/index.ts"],
    rules: {
      "@typescript-eslint/no-unsafe-class-instance-assignment": "off",
    },
  },
  {
    // Wallet/RPC mock callbacks are intentionally async without awaits.
    files: ["test/**/*.ts", "test/**/*.tsx"],
    rules: {
      "@typescript-eslint/require-await": "off",
    },
  },
  {
    // Malicious script-URL vectors are the point of these security test cases.
    files: [
      "test/unit/canonical.test.ts",
      "test/unit/xss.test.ts",
      "test/unit/avatar.test.ts",
      "test/unit/config.test.ts",
      "test/unit/signup-url.test.ts",
      "test/unit/markdown-escape.test.ts",
    ],
    rules: {
      "no-script-url": "off",
    },
  },
  {
    // The sync CLI (senior-dev supplied) relies on non-null assertions; keep the
    // strict rule scoped to src/test where we can enforce it cleanly.
    files: ["cli/**/*.ts"],
    rules: {
      "@typescript-eslint/no-non-null-assertion": "off",
    },
  },
  {
    ignores: [
      "dist/**",
      "node_modules/**",
      "eslint.config.js",
      "playwright.config.ts",
      "test/e2e/server.mjs",
    ],
  }
);
