import { expect, test } from "bun:test";
import {
  createElement,
  draw,
  env,
  load,
  nodes,
  styleOf,
  useThemeKind,
  type Node,
} from "./ui.support";
import "./ui-kit.support";

// One size of leading disc in a column (UL-73-SPACE-2 New 6): in a member list "Invite people" led with a 30 pt tile beside
// 40 pt avatars. A tile in a column of avatars is a disc of the avatar's diameter; alone in its group it stays a row tile.

const FormRow = await load("lists/FormRow.tsx", "FormRow");
const FormSection = await load("lists/FormSection.tsx", "FormSection");
const PagedSection = await load("lists/PagedSection.tsx", "PagedSection");

const noop = () => undefined;

/** The widths of the hosted discs that lead the group's rows, in order. */
function discs(rows: readonly unknown[]): number[] {
  return discsOf(draw(FormSection, { children: rows }));
}

function discsOf(tree: unknown): number[] {
  return nodes(tree, "SwiftRNHostView").flatMap((host: r<Node>) =>
    nodes(host, "View")
      .map((view: r<Node>) => styleOf(view).width)
      .filter((width): width is number => typeof width === "number")
      .slice(0, 1),
  );
}

test("iOS: a tile that leads a row among avatars is as wide as an avatar", () => {
  useThemeKind("ios");
  env.system.os = "ios";
  const tile = {
    key: "invite",
    title: "Invite people",
    leading: { kind: "tile", icon: "invite", tone: "accent" },
    onPress: noop,
  } as const;
  const member = {
    key: "you",
    title: "You",
    leading: { kind: "avatar", name: "You" },
  } as const;
  const among = discs([
    createElement(FormRow, tile),
    createElement(FormRow, member),
  ]);
  expect(among).toHaveLength(2);
  expect(among[0]).toBe(env.theme.size.avatar.list);
  expect(among[1]).toBe(env.theme.size.avatar.list);
  // A tile with nothing else in its group keeps the row tile's size, accent or not.
  const alone = discs([createElement(FormRow, tile)]);
  expect(alone[0]).toBe(env.theme.size.tile.row);
});

test("iOS: an accent disc in a glyph list keeps the glyph column's disc, not the avatar's", () => {
  useThemeKind("ios");
  env.system.os = "ios";
  const glyph = (key: string) =>
    createElement(FormRow, {
      key,
      title: key,
      leading: { kind: "tile", icon: "chats" },
      onPress: noop,
    });
  const among = discs([
    glyph("Spaces"),
    glyph("Memories"),
    createElement(FormRow, {
      key: "new",
      title: "New Space",
      leading: { kind: "tile", icon: "add", tone: "accent" },
      onPress: noop,
    }),
  ]);
  expect(among).toHaveLength(3);
  // Every row's disc is the row tile's, so the column holds one size.
  expect(new Set(among)).toEqual(new Set([env.theme.size.tile.row]));
});

test("iOS: a paged group declares its leading column, so its action row is the avatar's size beside rows the group cannot read (UL-72-SLOTS-6: Members)", () => {
  useThemeKind("ios");
  env.system.os = "ios";
  // The rows are slots and item components: the group's children carry no `leading` to infer the column from.
  const group = (extra: r<Record<string, unknown>>) =>
    draw(PagedSection, {
      title: "Members",
      noun: "members",
      empty: "No members",
      lead: {
        title: "Invite people",
        leading: { kind: "tile", icon: "invite", tone: "accent" },
        onPress: noop,
      },
      skeleton: {
        leading: "avatar",
        subtitle: true,
        rows: 1,
        label: "Loading",
      },
      read: {
        items: ["You"],
        state: "ready",
        failed: false,
        hasMore: false,
        loadingMore: false,
        loadMore: noop,
        retry: noop,
      },
      row: (name: string) => ({
        key: name,
        title: name,
        leading: { kind: "avatar", name },
      }),
      ...extra,
    });
  expect(discsOf(group({ leadingColumn: "avatar" }))[0]).toBe(
    env.theme.size.avatar.list,
  );
  expect(discsOf(group({}))[0]).toBe(env.theme.size.tile.row); // undeclared: unreadable rows leave the glyph column
  expect(discsOf(group({ leadingColumn: "glyph" }))[0]).toBe(
    env.theme.size.tile.row,
  );
});
