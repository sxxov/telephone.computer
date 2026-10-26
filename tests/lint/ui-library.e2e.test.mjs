import { expect, test } from "bun:test";
import { resolve } from "node:path";
import { ESLint } from "eslint";
import tseslint from "typescript-eslint";
import { rules } from "../../tooling/eslint/ui-library.mjs";

const root = resolve(import.meta.dirname, "../..");
const messenger = "packages/client/messenger";
const screen = `${messenger}/src/features/groups/screens/A.tsx`;
const component = `${messenger}/src/features/groups/components/flow/B.tsx`;
const route = `${messenger}/app/chats/index.tsx`;
const configured = new ESLint({ cwd: root });
const prefix = "telephone.computer/";
const ids = Object.keys(rules).map((name) => `${prefix}${name}`);

// The UI rules the repository's config applies to `target`, run on `source`.
async function lint(target, source) {
  const effective = await configured.calculateConfigForFile(
    resolve(root, target),
  );
  const applied = Object.fromEntries(
    ids
      .filter((id) => effective.rules[id])
      .map((id) => [id, effective.rules[id]]),
  );
  const eslint = new ESLint({
    cwd: root,
    overrideConfigFile: true,
    overrideConfig: {
      files: ["**/*.{ts,tsx}"],
      languageOptions: { parser: tseslint.parser },
      linterOptions: { noInlineConfig: true },
      plugins: { [prefix.slice(0, -1)]: { rules } },
      rules: applied,
    },
  });
  const [result] = await eslint.lintText(source, {
    filePath: resolve(root, target),
  });
  return result.messages.map((message) => message.ruleId);
}

async function only(id, target, source) {
  return (await lint(target, source)).filter((found) => found === id);
}

const cases = {
  "ui/allowed-imports": {
    valid: [
      'import { Text } from "../../../ui";',
      'import { Text } from "@/ui";',
      'import { Text } from "../../../ui/index";',
      'import { useState } from "react";',
      'import { Link, Stack, useRouter } from "expo-router";',
      'import { useQuery } from "@tanstack/react-query";',
      'import { source } from "@common/contracts/source";',
      'import { format } from "../../../lib/format";',
      'import { copy } from "../../../lib/platform/clipboard";',
      'import { chat } from "../../chats/api";',
      'import { Foo } from "../components/Foo";',
      'import { Bar } from "../screens/Bar";',
      'import { query } from "../../../api/query";',
      'import { app } from "../../../native/app";',
      'import { db } from "../../../db/local";',
      'import { drafts } from "../../../data/drafts";',
      'import { limits } from "../../../limits";',
      'export { value } from "../api";',
    ],
    invalid: [
      'import { View } from "react-native";',
      'import type { ViewStyle } from "react-native";',
      'import { Host } from "@expo/ui/swift-ui";',
      'import { Host } from "@expo/ui/jetpack-compose/modifiers";',
      'import { FlashList } from "@shopify/flash-list";',
      'import { GlassView } from "expo-glass-effect";',
      'import { GestureDetector } from "react-native-gesture-handler";',
      'import { useTheme } from "../../../ui/theme/useTheme";',
      'import { Text } from "@/ui/primitives/Text";',
      'import { Row } from "../../chats/components/ChatRow";',
      'import { Chats } from "../../chats/screens/ChatsScreen";',
      'import { module } from "../../../../modules/material-expressive";',
      'import { runtime } from "../../../connectors/runtime";',
      'export { View } from "react-native";',
      'export * from "../../../ui/theme/tokens";',
      'const lazy = import("react-native");',
      'const native = require("react-native");',
    ],
  },
  "ui/no-style": {
    valid: [
      'const a = <Text role="title">x</Text>;',
      'const a = <Box layout={{ gap: "md", padding: "lg" }} />;',
      'const a = <Text textStyle="title">x</Text>;',
      "const style = 1;",
    ],
    invalid: [
      "const a = <View style={{ flex: 1 }} />;",
      "const a = <View style={[styles.a, styles.b]} />;",
      "const a = <List contentContainerStyle={padding} />;",
      "const sheet = StyleSheet.create({ a: {} });",
      'import { StyleSheet } from "react-native";',
    ],
  },
  "ui/no-platform-branch": {
    valid: [
      'const text = platformText({ ios: "Face ID", android: "Fingerprint" });',
      'const same = value === "web";',
      "const named = iosVersionLabel;",
      "const flag = ios;",
    ],
    invalid: [
      'import { Platform } from "react-native";',
      'const os = Platform.OS === "ios";',
      "const pick = Platform.select({ ios: 1, android: 2 });",
      'const a = theme.platform === "android";',
      'const b = "ios" !== platform;',
      "const c = ios ? 1 : 2;",
      "const d = isAndroid ? 1 : 2;",
      "if (!isAndroid) work();",
      "const e = isIos && value;",
      'switch (platform) { case "ios": break; default: break; }',
    ],
  },
  "ui/no-native-ui": {
    valid: [
      'const a = <Stack.Screen options={{ title: "x" }} />;',
      "const a = <Stack.Screen options={{ headerShown: false }} />;",
      'const b = dialogs.confirm({ title: "x" });',
      "const c = Alerts.list;",
    ],
    invalid: [
      "const a = <Stack.SearchBar placeholder={x} />;",
      "const a = <Stack.Toolbar placement={x} />;",
      "const a = <Stack.Toolbar><Stack.Toolbar.Button /></Stack.Toolbar>;",
      'Alert.alert("Title");',
      'import { Alert } from "react-native";',
      "const bar = Stack.SearchBar;",
    ],
  },
  "ui/no-styling-constants": {
    valid: [
      "const PAGE_LIMIT = 50;",
      'const TITLE = "Size";',
      'const AVATAR_ROLE = "row";',
      "const SIZE = props.size;",
      "const NAMES = { a: 'b' };",
      "function f() { const GAP = 4; return GAP; }",
    ],
    invalid: [
      "const AVATAR_SIZE = 40;",
      "export const rowHeight = 8 * 2;",
      "const GAP = -4;",
      "const GLYPH = 18 as const;",
      "const INSETS = { top: 0, bottom: 8 };",
      "const SIZES = [24, 32];",
      "const BUBBLE_RADIUS = GAP * 2;",
      "const FADED_HEIGHT = 48, ROW_PADDING = 12;",
    ],
  },
};

for (const [name, { valid, invalid }] of Object.entries(cases)) {
  const id = `${prefix}${name}`;
  test(`${name} passes its valid samples and fails each invalid one`, async () => {
    for (const source of valid)
      expect({ source, found: await only(id, screen, source) }).toEqual({
        source,
        found: [],
      });
    for (const source of invalid)
      expect({
        source,
        found: (await only(id, screen, source)).length > 0,
      }).toEqual({
        source,
        found: true,
      });
  });
}

test("each rule has its own id in the config: five for screens, one for the kit", async () => {
  expect(ids).toEqual([
    "telephone.computer/ui/allowed-imports",
    "telephone.computer/ui/no-style",
    "telephone.computer/ui/no-platform-branch",
    "telephone.computer/ui/no-native-ui",
    "telephone.computer/ui/no-styling-constants",
    "telephone.computer/ui/kit-values",
  ]);
  const effective = await configured.calculateConfigForFile(
    resolve(root, screen),
  );
  for (const id of ids.slice(0, 5)) expect(effective.rules[id]).toEqual([2]);
  const kit = await configured.calculateConfigForFile(resolve(root, kitFile));
  expect(kit.rules["telephone.computer/ui/kit-values"]).toEqual([2]);
});

const kitFile = `${messenger}/src/ui/lists/Row.tsx`;
const kitValues = "telephone.computer/ui/kit-values";

test("ui/kit-values: a kit component names no colour, sets no raw number on a styling key, and derives no value from roles alone", async () => {
  for (const source of [
    "const a = { padding: theme.spacing[2], gap: theme.layout.item };",
    "const a = { top: 0, flex: 1, zIndex: 2 };",
    "const a = <HStack spacing={theme.spacing[2]} />;",
    "const a = { paddingBottom: insets.bottom + theme.spacing[2] };",
    "const a = { width: window.width - 2 * theme.spacing[3] };",
    "const a = (theme.size.hit - line) / 2;",
    "const a = items.length - 1;",
    'const a = { color: theme.color.text.primary, backgroundColor: "transparent" };',
  ])
    expect({ source, found: await only(kitValues, kitFile, source) }).toEqual({
      source,
      found: [],
    });
  for (const source of [
    'const a = { color: "#FF0000" };',
    'const a = { backgroundColor: "rgba(0,0,0,0.3)" };',
    "const a = { borderBottomWidth: 1 };",
    "const a = { marginTop: -4 };",
    "const a = <HStack spacing={10} />;",
    "const a = { borderRadius: theme.size.hit / 2 };",
    "const a = theme.layout.section - theme.layout.segmentGap * 2;",
    "const a = CONVERSATION.row.avatar + CONVERSATION.row.avatarGap;",
    'const a = { top: theme.platform === "ios" ? theme.spacing[2] + 4 : 0 };',
  ])
    expect({
      source,
      found: (await only(kitValues, kitFile, source)).length > 0,
    }).toEqual({ source, found: true });
});

test("ui/kit-values holds the kit only: not the theme, the catalogue, the artwork, a generated file or a screen", async () => {
  const raw = "const a = { width: 40 };";
  expect(await only(kitValues, kitFile, raw)).toEqual([kitValues]);
  for (const target of [
    `${messenger}/src/ui/theme/sizes.ts`,
    `${messenger}/src/ui/catalogue/lists/pages.tsx`,
    `${messenger}/src/ui/patterns/art/parts.tsx`,
    `${messenger}/src/ui/identity/art/brandShapes.ts`,
    screen,
    route,
  ])
    expect({ target, found: await only(kitValues, target, raw) }).toEqual({
      target,
      found: [],
    });
  expect(
    await only(kitValues, kitFile, `// Generated by scripts/art.ts\n${raw}`),
  ).toEqual([]);
});

test("the rules apply to routes and to feature screens and components only", async () => {
  for (const target of [
    `${messenger}/app/_layout.tsx`,
    `${messenger}/app/ui-catalogue/index.tsx`,
    route,
    screen,
    component,
  ])
    expect(await lint(target, 'import { View } from "react-native";')).toEqual([
      "telephone.computer/ui/allowed-imports",
    ]);
  for (const target of [
    `${messenger}/src/ui/primitives/Text.tsx`,
    `${messenger}/src/ui/theme/useTheme.ts`,
    `${messenger}/src/lib/platform/index.ts`,
    `${messenger}/src/features/groups/api.ts`,
    `${messenger}/src/features/groups/screens/useThing.ts`,
    `${messenger}/src/features/groups/hooks/Thing.tsx`,
    `${messenger}/modules/material-expressive/index.tsx`,
    "packages/server/api/src/main.ts",
    "tests/client/messenger/example.unit.test.tsx",
  ])
    expect(
      await lint(
        target,
        'import { StyleSheet, Platform } from "react-native"; const AVATAR_SIZE = 4; const a = Platform.OS === "ios"; StyleSheet.create({});',
      ),
    ).toEqual([]);
});

test("routes may import any feature, their siblings and, for the catalogue, its page screens", async () => {
  const feature = 'import { S } from "@/features/chats/screens/ChatsScreen";';
  expect(await lint(route, feature)).toEqual([]);
  expect(
    await lint(
      route,
      'import { F } from "../../src/features/groups/components/flow/FlowStack";',
    ),
  ).toEqual([]);
  expect(await lint(route, 'import { layout } from "./_layout";')).toEqual([]);
  const page = 'import { P } from "@/ui/catalogue/CataloguePageScreen";';
  expect(
    await lint(`${messenger}/app/ui-catalogue/[component].tsx`, page),
  ).toEqual([]);
  expect(await lint(route, page)).toEqual([
    "telephone.computer/ui/allowed-imports",
  ]);
  expect(
    await lint(
      `${messenger}/app/ui-catalogue/[component].tsx`,
      'import { t } from "@/ui/theme/useTheme";',
    ),
  ).toEqual(["telephone.computer/ui/allowed-imports"]);
});

test("a feature file may not reach into another feature's screens or components", async () => {
  const other = 'import { Row } from "../../chats/components/ChatRow";';
  expect(await lint(screen, other)).toEqual([
    "telephone.computer/ui/allowed-imports",
  ]);
  const own = `${messenger}/src/features/chats/screens/ChatsScreen.tsx`;
  expect(await lint(own, other)).toEqual([]);
});

test("a native element is reported once, not once per tag", async () => {
  expect(
    await lint(component, "const a = <Stack.Toolbar>text</Stack.Toolbar>;"),
  ).toEqual(["telephone.computer/ui/no-native-ui"]);
  expect(await lint(component, 'const a = Platform.OS === "ios";')).toEqual([
    "telephone.computer/ui/no-platform-branch",
  ]);
});
