import { expect, test } from "bun:test";
import "./ui.support";
import { formRows, rowOf, said } from "./space-native.support";
import { feature } from "./chats.support";
import { NO_FEATURES } from "./chat-features.support";
import {
  decorations,
  draw,
  everyNode,
  nodes,
  symbols,
  useThemeKind,
  type ThemeKind,
} from "./ui.support";
import { sourceFeaturesOf } from "../../../packages/client/messenger/src/features/chat-settings/features";

// The chat's Privacy & Security section (C137): what the source reports about
// the chat's privacy. Clearing memories and removing the chat from its Space
// end their own sections (ui.md 3.5; chat-settings-section-actions tests).

const PrivacyView = await feature(
  "chat-settings/components/PrivacyView.tsx",
  "PrivacyView",
);

const noop = () => undefined;
const KINDS: ThemeKind[] = ["ios", "android"];
const SOURCE = {
  disappearing: "Off",
  encryption: "Messages are end-to-end encrypted",
  permissions: "Only admins can change this. Mum is an admin.",
};

test("Privacy & Security is a headed section of what the source reports, information only, with no action of the app's own", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const tree = draw(PrivacyView, { features: SOURCE });
    expect(said(tree)).toContain("Privacy & Security");
    // ui.md 3.5's order, as segments of one section: the group's permissions are not a card of their own.
    expect(formRows(tree).map((row) => row.label)).toEqual([
      "Disappearing messages, Off",
      "Encryption, Messages are end-to-end encrypted",
      "Group permissions, Only admins can change this. Mum is an admin.",
    ]);
    // What the source reports is information, not an action.
    for (const row of formRows(tree)) expect(row.press).toBeUndefined();
    expect(
      rowOf(tree, "Encryption, Messages are end-to-end encrypted").press,
    ).toBeUndefined();
    expect(symbols(tree, "lock")).toHaveLength(1);
    // Clear all memories and Remove from Space are at the end of their own sections.
    expect(said(tree)).not.toContain("Clear");
    expect(said(tree)).not.toContain("Remove");
    expect(symbols(tree, "trash")).toHaveLength(0);
    expect(nodes(tree, "ConfirmationDialog")).toHaveLength(0);
    expect(nodes(tree, "AlertDialog")).toHaveLength(0);
    expect(decorations(tree)).toEqual([]);
  }
});

test("each row is there only when the source reports it, and a source that reports neither has no section", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    expect(everyNode(draw(PrivacyView, { features: {} }))).toHaveLength(0);
    const only = (features: r<Record<string, string>>) =>
      formRows(draw(PrivacyView, { features })).map((row) => row.label);
    expect(only({ disappearing: "Off" })).toEqual([
      "Disappearing messages, Off",
    ]);
    expect(only({ encryption: "Messages are end-to-end encrypted" })).toEqual([
      "Encryption, Messages are end-to-end encrypted",
    ]);
    expect(
      only({ permissions: "Every member can edit this group's info." }),
    ).toEqual(["Group permissions, Every member can edit this group's info."]);
  }
});

test("the source's privacy settings come from what it reports", () => {
  useThemeKind("ios");
  const features = sourceFeaturesOf(
    {
      ...NO_FEATURES,
      disappearing: { timerMs: 604_800_000, options: [] },
      encryption: "end_to_end",
    },
    { invite: noop, exit: () => Promise.resolve() },
  );
  const tree = draw(PrivacyView, { features });
  expect(formRows(tree).map((row) => row.label)).toEqual([
    "Disappearing messages, 7 days",
    "Encryption, Messages are end-to-end encrypted",
  ]);
});
