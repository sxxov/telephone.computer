import parser from "@typescript-eslint/parser";
import parameterMutability from "./tooling/eslint/require-parameter-mutability.mjs";

export default [
  {
    ignores: [
      "**/node_modules/**",
      "docs/scratch/**",
      "packages/**/dist/**",
      "legacy/packages/**/dist/**",
      ".build/**",
      "tests/lint/fixtures/invalid/**",
      "tests/lint/fixtures/type-effects.ts",
    ],
  },
  {
    files: ["**/*.ts", "**/*.tsx"],
    languageOptions: {
      parser,
      parserOptions: {
        project: ["./tsconfig.json", "./messenger/tsconfig.json", "./tests/lint/fixtures/tsconfig.json"],
        tsconfigRootDir: import.meta.dirname,
      },
    },
    linterOptions: { noInlineConfig: true },
    plugins: {
      telephone: { rules: { "require-parameter-mutability": parameterMutability } },
    },
    rules: { "telephone/require-parameter-mutability": "error" },
  },
];
