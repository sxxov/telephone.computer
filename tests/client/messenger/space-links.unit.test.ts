import {
  GROUP_ICON_COLORS,
  GROUP_ICON_GLYPHS,
} from "@common/contracts/http/group-icons";
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  chooseIcon,
  COLOR_OPTIONS,
  GLYPH_OPTIONS,
  iconLook,
} from "../../../packages/client/messenger/src/features/groups/icon";
import {
  inviteMessage,
  inviteToken,
} from "../../../packages/client/messenger/src/features/groups/invite-link";
import {
  linkAnswerText,
  linkRows,
} from "../../../packages/client/messenger/src/features/groups/invite-links";
import {
  emptyDraft,
  toggleContact,
} from "../../../packages/client/messenger/src/features/groups/draft";
import { spaceResultText } from "../../../packages/client/messenger/src/features/groups/text";
import { SPACE_ICON_TINTS } from "../../../packages/client/messenger/src/ui/theme/tokens";

import "./ui.support";

// The icon table holds only types from expo-symbols, so it loads under the mocks `ui.support` sets up.
const { ICONS } =
  await import("../../../packages/client/messenger/src/ui/icons");

// Space invite links and icons (P3-21): the link and what is pasted back, the rows that list links, and the
// icon's glyphs and colours as the app draws them.

const TOKEN = "Ab1_-".repeat(8) + "xyz";

test("the invite link names the app's own scheme, and the token is found in a link, a message that holds one, or a bare code", () => {
  expect(TOKEN).toHaveLength(43);
  const config = readFileSync(
    fileURLToPath(
      new URL(
        "../../../packages/client/messenger/app.config.ts",
        import.meta.url,
      ),
    ),
    "utf8",
  );
  const scheme = /scheme: "([^"]+)"/u.exec(config)?.[1];
  const link = `${scheme}://join/${TOKEN}`;

  const message = inviteMessage("Family", TOKEN);
  expect(message).toBe(
    `Join “Family” on telephone.computer: ${scheme}://join/${TOKEN}`,
  );
  expect(inviteToken(link)).toBe(TOKEN);
  expect(inviteToken(message)).toBe(TOKEN);
  expect(inviteToken(`  ${message}\n`)).toBe(TOKEN);
  // An email invitation's code is a token as it is; the server judges what is not one.
  expect(inviteToken(`  ${TOKEN} `)).toBe(TOKEN);
  expect(inviteToken("not a code")).toBe("not a code");
  // A token that runs on past 43 characters is not a link's token.
  expect(inviteToken(`${link}extra`)).toBe(`${link}extra`);
});

test("links are listed with how many people they let in and the day they lapse, newest first as the server sent them", () => {
  const day = Date.UTC(2026, 9, 24, 12);
  // The day is the one in the phone's time zone.
  const lapse = (timeZone: string) =>
    linkRows(
      [{ linkId: "x", createdAt: 0, expiresAt: day, maxUses: 5, uses: 0 }],
      timeZone,
    )[0]!.subtitle;
  expect(lapse("UTC")).toBe("0 of 5 joined · Expires Oct 24");
  expect(lapse("Pacific/Kiritimati")).toBe("0 of 5 joined · Expires Oct 25");
  expect(
    linkRows(
      [
        { linkId: "b", createdAt: 1, expiresAt: day, maxUses: 50, uses: 3 },
        { linkId: "a", createdAt: 0, expiresAt: day, maxUses: 50, uses: 50 },
      ],
      "UTC",
    ),
  ).toEqual([
    {
      linkId: "b",
      subtitle: "3 of 50 joined · Expires Oct 24",
      revokeLabel: "Revoke the invite link, 3 of 50 joined",
    },
    {
      linkId: "a",
      subtitle: "50 of 50 joined · Expires Oct 24",
      revokeLabel: "Revoke the invite link, 50 of 50 joined",
    },
  ]);
  expect(linkRows([])).toEqual([]);
  expect(linkAnswerText("created")).toBe("");
  expect(linkAnswerText("revoked")).toBe("");
  expect(linkAnswerText(undefined)).toBe("");
  expect(linkAnswerText("not_authorized")).toBe(
    "You cannot manage invite links in this Space.",
  );
});

test("every glyph the contract offers is in the icon table and every colour has an avatar tint", () => {
  expect(GLYPH_OPTIONS.map((option) => option.key)).toEqual([
    ...GROUP_ICON_GLYPHS,
  ]);
  expect(COLOR_OPTIONS.map((option) => option.key)).toEqual([
    ...GROUP_ICON_COLORS,
  ]);
  for (const option of GLYPH_OPTIONS) {
    expect(Object.keys(ICONS)).toContain(option.icon);
    expect(option.label).not.toBe("");
  }
  COLOR_OPTIONS.forEach((option, place) => {
    expect(option.tone).toBe(place);
    expect(SPACE_ICON_TINTS[option.tone]).toBeDefined();
  });
  // A choice offered is a choice drawn as itself.
  for (const glyph of GLYPH_OPTIONS)
    for (const color of COLOR_OPTIONS)
      expect(iconLook({ glyph: glyph.key, color: color.key })).toEqual({
        icon: glyph.icon,
        tone: color.tone,
      });
});

test("a Space without an icon draws none, and a glyph or colour a newer server added is drawn by default, in the neutral grey and no colour (C135)", () => {
  expect(iconLook(null)).toBeNull();
  expect(iconLook(undefined)).toBeNull();
  const fallback = iconLook({ glyph: "rocket", color: "chartreuse" });
  expect(fallback).toEqual({ icon: "space", tone: null });
  // Only the unknown half falls back.
  expect(iconLook({ glyph: "heart", color: "chartreuse" })).toEqual({
    icon: "heart",
    tone: fallback!.tone,
  });
});

test("the picker's choice reaches the Space only as an icon the contract offers", () => {
  const applied: unknown[] = [];
  const apply = (icon: unknown) => applied.push(icon);
  chooseIcon({ glyph: "heart", color: "teal" }, apply);
  chooseIcon(null, apply);
  chooseIcon({ glyph: "rocket", color: "teal" }, apply);
  chooseIcon({ glyph: "heart", color: "chartreuse" }, apply);
  expect(applied).toEqual([{ glyph: "heart", color: "teal" }, null]);
});

test("a new Space starts with no icon, and a result that says what failed after the Space was made says to try again", () => {
  const draft = emptyDraft();
  expect(draft.icon).toBeNull();
  expect(draft.link).toBe(false);
  expect(toggleContact(draft, "mum").contacts.has("mum")).toBe(true);
  expect(spaceResultText({ kind: "icon_failed" })).toBe(
    "Could not set the Space's icon. Your Space was made: try again to finish.",
  );
  expect(spaceResultText({ kind: "link_failed" })).toBe(
    "Could not make the invite link. Your Space was made: try again to finish.",
  );
  // A plan with no seat left is not cured by trying again, and the words do not say it is.
  const full = spaceResultText({ kind: "link_failed", reason: "seat_limit" });
  expect(full).toContain("no seat");
  expect(full).not.toContain("try again");
  expect(
    spaceResultText({
      kind: "created",
      groupId: "g",
      invitations: [],
      link: null,
    }),
  ).toBe("");
});
