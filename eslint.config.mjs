import { readFileSync } from "node:fs";
import tseslint from "typescript-eslint";
import wrMustWrite from "./tooling/eslint/wr-must-write.mjs";
import tursoPlatformImports from "./tooling/eslint/turso-platform-imports.mjs";
import * as uiLibrary from "./tooling/eslint/ui-library.mjs";

const ratchet = JSON.parse(
  readFileSync(new URL("./tooling/legacy-files.json", import.meta.url), "utf8"),
);
const codeFiles = ["**/*.{js,mjs,ts,tsx}"];
const typedFiles = ["**/*.{ts,tsx}"];
const testFiles = ["**/*.{unit,db,e2e,scenario,live}.test.{js,mjs,ts,tsx}"];
const appFiles = [
  "packages/server/{api,ingest-worker,notification-relay}/**/*.{js,mjs,ts,tsx}",
];
const readonlyAllow = [
  "r",
  "re",
  "wr",
  {
    from: "lib",
    name: [
      "ReadonlySet",
      "ReadonlyMap",
      "ReadonlyArray",
      "AbortSignal",
      "Request",
      "Response",
      "Headers",
      "URL",
      "WebSocket",
    ],
  },
  { from: "package", package: "kysely", name: ["Kysely", "Transaction"] },
  { from: "package", package: "@libsql/core", name: "Client" },
  { from: "package", package: "bun", name: "ServerWebSocket" },
  { from: "package", package: "arktype", name: "Type" },
  { from: "package", package: "hono", name: ["Context", "Next"] },
  {
    from: "file",
    path: "packages/server/common/control-db/client.ts",
    name: "ControlDb",
  },
];
const genuineHandleDeclarations = [
  { file: "packages/server/common/control-db/client.ts", name: "ControlDb" },
];
const readonlyNames = [
  ...new Set(
    readonlyAllow.flatMap((entry) =>
      typeof entry === "string"
        ? [entry]
        : typeof entry.name === "string"
          ? [entry.name]
          : entry.name,
    ),
  ),
]
  .sort()
  .map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
  .join("|");
const localHandleName = {
  selector: `TSTypeAliasDeclaration[id.name=/^(${readonlyNames})$/], TSInterfaceDeclaration[id.name=/^(${readonlyNames})$/]`,
  message:
    "Do not declare a local type named like an allowlisted handle: prefer-readonly-parameter-types matches allowlist entries by alias name, so this would bypass the readonly check.",
};
const commonSyntax = [
  {
    selector: "CatchClause:not([param])",
    message: "Bind and handle the error, or rethrow it with cause.",
  },
  {
    selector:
      "CallExpression[callee.object.name=JSON][callee.property.name=parse] > CallExpression[callee.object.name=JSON][callee.property.name=stringify]",
    message: "Pass readonly data instead of cloning through JSON.",
  },
];
const clone = {
  selector:
    "CallExpression:matches([callee.name=structuredClone],[callee.object.name=/^(globalThis|global|window)$/][callee.property.name=structuredClone],[callee.object.name=/^(globalThis|global|window)$/][callee.property.value=structuredClone])",
  message: "Use readonly ownership; structuredClone belongs only in platform.",
};
const consoleUse = {
  selector:
    "MemberExpression:matches([object.name=console],[object.object.name=/^(globalThis|global|window)$/][object.property.name=console])",
  message: "Use the allowlisted platform logger.",
};
const timer = {
  selector:
    "CallExpression:matches([callee.name=/^(setTimeout|setInterval)$/],[callee.object.name=/^(globalThis|global|window)$/][callee.property.name=/^(setTimeout|setInterval)$/],[callee.object.name=/^(globalThis|global|window)$/][callee.property.value=/^(setTimeout|setInterval)$/])",
  message: "Use platform deadlines; app timers belong in schedulers.",
};
const fetchCall = {
  selector:
    "CallExpression:matches([callee.name=fetch],[callee.object.name=/^(globalThis|global|window)$/][callee.property.name=fetch],[callee.object.name=/^(globalThis|global|window)$/][callee.property.value=fetch])",
  message: "Network calls belong in adapters or the LLM gateway.",
};
const outsidePlatform = [...commonSyntax, clone];
const ordinarySyntax = [...outsidePlatform, consoleUse];
const tursoPlatformPath = {
  name: "@server/api/adapters/turso-platform",
  message: "Only API main.ts may import the Turso Platform adapter.",
};
const importGroups = [
  "**/packages/*/*/**",
  "../../*/src/**",
  "../../../*/src/**",
  "../../../../*/src/**",
  "../../../packages/*/*/**",
  "**/legacy/**",
  "legacy/**",
  "legacy-*",
];

function safety(ruleId, options, files = codeFiles, ignores = []) {
  return {
    files,
    ignores: [...(ratchet.safety[ruleId] ?? []), ...ignores],
    rules: { [ruleId]: options },
  };
}

function handleCollisionLayers(layer) {
  const files = [...new Set(genuineHandleDeclarations.map(({ file }) => file))];
  const syntax = layer.rules["no-restricted-syntax"].slice(1);
  return [
    {
      ...layer,
      ignores: [...layer.ignores, ...files],
      rules: { "no-restricted-syntax": ["error", ...syntax, localHandleName] },
    },
    ...files.map((file) => {
      const exclusions = genuineHandleDeclarations
        .filter((declaration) => declaration.file === file)
        .map(({ name }) => `:not([id.name="${name}"])`)
        .join("");
      return {
        ...layer,
        files: layer.files.map((pattern) => [
          ...(Array.isArray(pattern) ? pattern : [pattern]),
          file,
        ]),
        rules: {
          "no-restricted-syntax": [
            "error",
            ...syntax,
            {
              ...localHandleName,
              selector: `TSTypeAliasDeclaration[id.name=/^(${readonlyNames})$/]${exclusions}, TSInterfaceDeclaration[id.name=/^(${readonlyNames})$/]${exclusions}`,
            },
          ],
        },
      };
    }),
  ];
}

const syntaxLayers = [
  safety("no-restricted-syntax", ["error", ...commonSyntax]),
  safety("no-restricted-syntax", ["error", ...outsidePlatform], codeFiles, [
    "packages/server/common/platform/**",
  ]),
  safety("no-restricted-syntax", ["error", ...ordinarySyntax], codeFiles, [
    "packages/server/common/platform/**",
    "scripts/**",
  ]),
  safety(
    "no-restricted-syntax",
    ["error", ...ordinarySyntax, fetchCall],
    ["packages/server/common/{memory,suggest}/**/*.{js,mjs,ts,tsx}"],
  ),
  safety(
    "no-restricted-syntax",
    ["error", ...ordinarySyntax, timer, fetchCall],
    appFiles,
    [
      "packages/server/{api,ingest-worker,notification-relay}/src/adapters/**",
      "packages/server/{api,ingest-worker,notification-relay}/src/schedulers/**",
    ],
  ),
  safety(
    "no-restricted-syntax",
    ["error", ...ordinarySyntax, timer],
    [
      "packages/server/{api,ingest-worker,notification-relay}/src/adapters/**/*.{js,mjs,ts,tsx}",
    ],
  ),
  safety(
    "no-restricted-syntax",
    ["error", ...ordinarySyntax, fetchCall],
    [
      "packages/server/{api,ingest-worker,notification-relay}/src/schedulers/**/*.{js,mjs,ts,tsx}",
    ],
  ),
];

export default [
  {
    ignores: [
      ".claude/**",
      "**/node_modules/**",
      "docs/scratch/**",
      "packages/**/dist/**",
      ".build/**",
      "tests/lint/fixtures/invalid/**",
      "tests/lint/fixtures/**/invalid/**",
      "tests/lint/fixtures/type-effects.ts",
    ],
  },
  { linterOptions: { noInlineConfig: true } },
  {
    files: codeFiles,
    plugins: {
      "telephone.computer": {
        rules: {
          "wr-must-write": wrMustWrite,
          ...tursoPlatformImports.rules,
          ...uiLibrary.rules,
        },
      },
    },
  },
  {
    files: typedFiles,
    languageOptions: {
      parser: tseslint.parser,
      parserOptions: {
        project: [
          "./tsconfig.json",
          "./packages/client/messenger/tsconfig.json",
          "./tests/lint/fixtures/tsconfig.json",
        ],
        tsconfigRootDir: import.meta.dirname,
      },
    },
    linterOptions: { noInlineConfig: true },
    plugins: {
      "@typescript-eslint": tseslint.plugin,
    },
    rules: {
      "@typescript-eslint/prefer-readonly-parameter-types": [
        "error",
        {
          allow: readonlyAllow,
          checkParameterProperties: true,
          ignoreInferredTypes: true,
          treatMethodsAsReadonly: true,
        },
      ],
    },
  },
  {
    files: typedFiles,
    rules: { "telephone.computer/wr-must-write": "error" },
  },
  uiLibrary.block,
  uiLibrary.kitBlock,
  ...[
    "no-floating-promises",
    "no-misused-promises",
    "only-throw-error",
    "switch-exhaustiveness-check",
  ].map((name) => safety(`@typescript-eslint/${name}`, "error", typedFiles)),
  ...handleCollisionLayers({
    files: typedFiles,
    ignores: ["types/mutability.d.ts"],
    rules: { "no-restricted-syntax": ["error"] },
  }),
  ...syntaxLayers.flatMap((layer) => [
    layer,
    ...handleCollisionLayers({
      ...layer,
      files: layer.files.map((pattern) => [pattern, ...typedFiles]),
      ignores: [...layer.ignores, "types/mutability.d.ts"],
    }),
  ]),
  safety("no-restricted-imports", [
    "error",
    { patterns: [{ group: importGroups, caseSensitive: true }] },
  ]),
  safety(
    "no-restricted-imports",
    [
      "error",
      {
        paths: [tursoPlatformPath],
        patterns: [{ group: importGroups, caseSensitive: true }],
      },
    ],
    ["packages/**/*.{js,mjs,ts,tsx}"],
    ["packages/server/api/src/main.ts"],
  ),
  safety(
    "telephone.computer/turso-platform-imports",
    "error",
    ["packages/**/*.{js,mjs,ts,tsx}"],
    ["packages/server/api/src/main.ts"],
  ),
  safety(
    "no-restricted-imports",
    [
      "error",
      {
        patterns: [
          {
            group: [
              ...importGroups,
              "!../../../packages/client/messenger",
              "../../../packages/client/messenger/*",
              "!../../../packages/client/messenger/src",
              "!../../../packages/client/messenger/src/**",
            ],
            caseSensitive: true,
          },
        ],
      },
    ],
    ["tests/client/messenger/**/*.{js,mjs,ts,tsx}"],
  ),
  // Route files reach `src` through the `@/` alias (tsconfig `paths`); inside `src` imports stay relative.
  safety(
    "no-restricted-imports",
    [
      "error",
      {
        paths: [tursoPlatformPath],
        patterns: [
          { group: importGroups, caseSensitive: true },
          { group: ["@/*"], message: "Use relative imports inside src." },
        ],
      },
    ],
    ["packages/client/messenger/{src,modules}/**/*.{js,mjs,ts,tsx}"],
  ),
  {
    files: ["scripts/mvcc-spike/turso-driver.ts"],
    rules: {
      "@typescript-eslint/prefer-readonly-parameter-types": [
        "error",
        {
          allow: [
            ...readonlyAllow,
            {
              from: "package",
              package: "@tursodatabase/database",
              name: "Database",
            },
            {
              from: "package",
              package: "@tursodatabase/serverless",
              name: "Connection",
            },
          ],
          checkParameterProperties: true,
          ignoreInferredTypes: true,
          treatMethodsAsReadonly: true,
        },
      ],
      "no-restricted-syntax": [
        "error",
        ...outsidePlatform,
        localHandleName,
        {
          selector:
            "TSTypeAliasDeclaration[id.name='Database'], TSInterfaceDeclaration[id.name='Database']",
          message:
            "Do not declare a local type named like the allowlisted native Database handle.",
        },
        {
          selector:
            "TSTypeAliasDeclaration[id.name='Connection'], TSInterfaceDeclaration[id.name='Connection']",
          message:
            "Do not declare a local type named like the allowlisted native Connection handle.",
        },
      ],
    },
  },
  {
    files: codeFiles,
    ignores: ratchet.shape,
    rules: {
      "max-lines": [
        "error",
        { max: 400, skipBlankLines: true, skipComments: true },
      ],
      "max-lines-per-function": [
        "error",
        { max: 80, skipBlankLines: true, skipComments: true },
      ],
      complexity: ["error", 15],
      "max-depth": ["error", 4],
    },
  },
  {
    files: testFiles,
    ignores: ratchet.shape,
    rules: {
      "max-lines": [
        "error",
        { max: 800, skipBlankLines: true, skipComments: true },
      ],
      "max-lines-per-function": "off",
    },
  },
];
