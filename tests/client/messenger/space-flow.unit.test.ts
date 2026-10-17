import { expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  chatSections,
  chatsByName,
  chatSubtitle,
  chooserItems,
  INDEX_LETTERS,
  jumpTarget,
  letterIndices,
  shortName,
} from "../../../packages/client/messenger/src/features/groups/chooser";
import { suggestedContacts } from "../../../packages/client/messenger/src/features/groups/contacts";
import {
  addEmail,
  canContinueFromChats,
  canContinueFromDetails,
  canSubscribe,
  chatsSummary,
  emptyDraft,
  invitedCount,
  isPicked,
  pickedRows,
  removeEmail,
  toggleAll,
  toggleContact,
  togglePick,
  type GroupDraft,
} from "../../../packages/client/messenger/src/features/groups/draft";
import { memberRow } from "../../../packages/client/messenger/src/features/groups/members";
import {
  billingNote,
  continueLabel,
  PLANS,
  restoreText,
} from "../../../packages/client/messenger/src/features/groups/plans";
import {
  FLOW_ROUTES,
  FLOW_SCREENS,
  flowPresentation,
  nextRoute,
  STEP_COUNT,
  stepLabel,
  stepNumber,
  type FlowStep,
} from "../../../packages/client/messenger/src/features/groups/steps";
import {
  accountText,
  deleteText,
  errorText,
  memberChangeText,
  spaceResultText,
} from "../../../packages/client/messenger/src/features/groups/text";
import { chatWith, rowsOf } from "./chats.support";
import { message } from "./read-model.support";

const STEPS: FlowStep[] = ["welcome", "chats", "details", "invite", "plan"];

test("the flow goes welcome, then four numbered steps, each a route of the nested stack under app/groups/new", () => {
  expect(STEPS.map(stepNumber)).toEqual([0, 1, 2, 3, 4]);
  expect(STEP_COUNT).toBe(4);
  expect(STEPS.map(nextRoute)).toEqual([
    "/groups/new/chats",
    "/groups/new/details",
    "/groups/new/invite",
    "/groups/new/plan",
    null,
  ]);
  // "Step 2 of 4" sits under each numbered step's title.
  expect(STEPS.slice(1).map(stepLabel)).toEqual([
    "Step 1 of 4",
    "Step 2 of 4",
    "Step 3 of 4",
    "Step 4 of 4",
  ]);
  // The route the Chats carousel already pushes is the welcome, the stack's first screen.
  expect(FLOW_ROUTES.welcome).toBe("/groups/new");
  expect(FLOW_ROUTES.plans).toBe("/groups/new/plans");
  // Every route is a screen of the nested stack, named once, with the large title it draws.
  expect(FLOW_SCREENS.map((screen) => screen.name)).toEqual([
    "index",
    "chats",
    "details",
    "invite",
    "plan",
    "plans",
  ]);
  for (const route of Object.values(FLOW_ROUTES)) {
    const name = route.slice("/groups/new".length + 1) || "index";
    expect(FLOW_SCREENS.map((screen) => String(screen.name))).toContain(name);
  }
  expect(FLOW_SCREENS.map((screen) => screen.title)).toEqual([
    "Create a Space",
    "Choose Chats",
    "Space Details",
    "Invite Members",
    "Your Space",
    "All Plans",
  ]);
});

test("the flow is a sheet on iOS that can be dragged down and a full-screen modal on Android, and the outer route draws no bar", () => {
  expect(flowPresentation("ios")).toEqual({
    headerShown: false,
    presentation: "formSheet",
    sheetAllowedDetents: [1],
    sheetGrabberVisible: true,
  });
  expect(flowPresentation("android")).toEqual({
    headerShown: false,
    presentation: "fullScreenModal",
    animation: "slide_from_bottom",
  });
});

const keysOf = (draft: r<GroupDraft>) => [...draft.keys].sort();
const LOADED = ["a", "b", "c"];

test("a chat is picked or not, and Select All picks every chat, including ones linked later", () => {
  let draft: GroupDraft = emptyDraft();
  expect(canContinueFromChats(draft)).toBe(false);
  draft = togglePick(draft, "b", LOADED);
  expect(keysOf(draft)).toEqual(["b"]);
  expect(isPicked(draft, "b")).toBe(true);
  expect(isPicked(draft, "a")).toBe(false);
  expect(canContinueFromChats(draft)).toBe(true);
  draft = togglePick(draft, "b", LOADED);
  expect(canContinueFromChats(draft)).toBe(false);
  draft = toggleAll(draft);
  expect(draft.all).toBe(true);
  // Select All needs no list of chats: it holds those found later too.
  expect(draft.keys.size).toBe(0);
  expect(LOADED.every((key) => isPicked(draft, key))).toBe(true);
  expect(isPicked(draft, "linked-later")).toBe(true);
  expect(canContinueFromChats(draft)).toBe(true);
  expect(chatsSummary(draft)).toBe("All chats");
  draft = toggleAll(draft);
  expect(draft.all).toBe(false);
  expect(canContinueFromChats(draft)).toBe(false);
});

test("taking one chat off while Select All is on keeps the other chats on this phone as a list", () => {
  const all = toggleAll(emptyDraft());
  const draft = togglePick(all, "b", LOADED);
  expect(draft.all).toBe(false);
  expect(keysOf(draft)).toEqual(["a", "c"]);
  expect(isPicked(draft, "b")).toBe(false);
  expect(chatsSummary(draft)).toBe("2 chats");
  expect(chatsSummary(togglePick(emptyDraft(), "a", LOADED))).toBe("1 chat");
});

test("the strip of picks lists the chosen chats among those loaded, in list order", () => {
  const rows = rowsOf([
    chatWith(1, 30, { title: "Mum" }),
    chatWith(2, 20, { title: "Hafiz" }),
    chatWith(3, 10, { title: "Tan family" }),
  ]);
  const keys = rows.map((row) => row.chatKey);
  const some = togglePick(
    togglePick(emptyDraft(), keys[2]!, keys),
    keys[0]!,
    keys,
  );
  expect(pickedRows(some, rows).map((row) => row.summary.title)).toEqual([
    "Mum",
    "Tan family",
  ]);
  expect(pickedRows(toggleAll(emptyDraft()), rows)).toHaveLength(3);
});

test("a name is needed to continue, and Subscribe needs chats, a name and an account", () => {
  let draft: GroupDraft = emptyDraft();
  expect(canContinueFromDetails(draft)).toBe(false);
  draft = { ...draft, name: "   " };
  expect(canContinueFromDetails(draft)).toBe(false);
  draft = { ...draft, name: " Family " };
  expect(canContinueFromDetails(draft)).toBe(true);
  const ready = { account: true, reading: "done" } as const;
  expect(canSubscribe(draft, ready)).toBe(false);
  const chosen = togglePick(draft, "a", LOADED);
  expect(canSubscribe(chosen, ready)).toBe(true);
  expect(canSubscribe(chosen, { ...ready, account: false })).toBe(false);
  // Select All shares every chat on this phone, so each must be read first.
  const all = toggleAll(draft);
  expect(canSubscribe(all, { account: true, reading: "reading" })).toBe(false);
  expect(canSubscribe(all, { account: true, reading: "failed" })).toBe(true);
  expect(canSubscribe(chosen, { account: true, reading: "reading" })).toBe(
    true,
  );
});

test("invitations by address are checked once, kept lower case and without repeats", () => {
  const draft = emptyDraft();
  const added = addEmail(draft, "  Mei.Tan@Example.com ");
  expect(added.kind).toBe("added");
  if (added.kind !== "added") return;
  expect(added.draft.emails).toEqual(["mei.tan@example.com"]);
  expect(addEmail(added.draft, "MEI.TAN@example.com")).toEqual({
    kind: "duplicate",
  });
  expect(addEmail(draft, "not an address")).toEqual({ kind: "invalid" });
  expect(addEmail(draft, "")).toEqual({ kind: "invalid" });
  const withContact = toggleContact(added.draft, "chat-key");
  expect(invitedCount(withContact)).toBe(2);
  expect(toggleContact(withContact, "chat-key").contacts.size).toBe(0);
  expect(removeEmail(withContact, "mei.tan@example.com").emails).toEqual([]);
});

test("chats are sorted by name under their first letter, with other starts under #", () => {
  const rows = rowsOf([
    chatWith(1, 90, { title: "Wei Jie Tan" }),
    chatWith(2, 80, { title: "Hafiz" }),
    chatWith(3, 70, { title: "mum" }),
    chatWith(4, 60, { title: "Álvaro" }),
    chatWith(5, 50, { title: "家人" }),
    chatWith(6, 40, { title: "Badminton Sat" }),
    chatWith(7, 30, { title: "Mei" }),
  ]);
  const sections = chatSections(rows, "");
  expect(sections.map((section) => section.letter)).toEqual([
    "A",
    "B",
    "H",
    "M",
    "W",
    "#",
  ]);
  const m = sections.find((section) => section.letter === "M")!;
  expect(m.rows.map((row) => row.summary.title)).toEqual(["Mei", "mum"]);
  expect(sections[0]!.rows[0]!.summary.title).toBe("Álvaro");
  expect(sections.at(-1)!.rows[0]!.summary.title).toBe("家人");
  expect(INDEX_LETTERS).toHaveLength(27);
  expect(INDEX_LETTERS[0]).toBe("A");
  expect(INDEX_LETTERS.at(-1)).toBe("#");
});

test("a search keeps the chats whose name or source matches, in any case", () => {
  const rows = rowsOf([
    chatWith(1, 90, { title: "Tan family" }),
    chatWith(2, 80, { title: "Hafiz" }),
    chatWith(3, 70, { title: "Tanya" }),
  ]);
  const titles = (query: string) =>
    chatSections(rows, query).flatMap((section) =>
      section.rows.map((row) => row.summary.title),
    );
  expect(titles("TAN")).toEqual(["Tan family", "Tanya"]);
  expect(titles(" hafiz ")).toEqual(["Hafiz"]);
  // The source counts: every test chat is on WhatsApp.
  expect(titles("whatsapp")).toHaveLength(3);
  expect(titles("zzz")).toEqual([]);
  expect(chatSections([], "")).toEqual([]);
  expect(chatSubtitle(rows[0]!)).toBe("WhatsApp");
  expect(shortName(rows[0]!)).toBe("Tan");
});

test("the list is flat, a letter then its chats, and the letters' places are where Android's headers stick", () => {
  const rows = rowsOf(
    ["Mum", "Mei", "Badminton", "Hafiz", "Hana"].map((title, index) =>
      chatWith(index + 1, 100 - index, { title }),
    ),
  );
  const items = chooserItems(chatSections(rows, ""));
  expect(
    items.map((item) =>
      item.kind === "letter" ? item.letter : item.row.summary.title,
    ),
  ).toEqual(["B", "Badminton", "H", "Hafiz", "Hana", "M", "Mei", "Mum"]);
  expect(letterIndices(items)).toEqual([0, 2, 5]);
  expect(new Set(items.map((item) => item.key)).size).toBe(items.length);
  expect(chooserItems([])).toEqual([]);
  expect(letterIndices([])).toEqual([]);
  // The same chats as one list by name, for the form's section on the Space screen, narrowed by a search.
  expect(chatsByName(rows, "").map((row) => row.summary.title)).toEqual([
    "Badminton",
    "Hafiz",
    "Hana",
    "Mei",
    "Mum",
  ]);
  expect(chatsByName(rows, "han").map((row) => row.summary.title)).toEqual([
    "Hana",
  ]);
});

test("the index jumps to the first letter at or after the one tapped, '#' to the last letter, and nowhere with no chats", () => {
  const rows = rowsOf(
    ["Badminton", "Hafiz", "Mum", "Tan family", "Wei Jie", "家人"].map(
      (title, index) => chatWith(index + 1, 100 - index, { title }),
    ),
  );
  const items = chooserItems(chatSections(rows, ""));
  // One letter, then one chat, for each of B, H, M, T, W and #.
  const at = (letter: string) =>
    items.findIndex((item) => item.kind === "letter" && item.letter === letter);
  expect(at("B")).toBe(0);
  expect(at("#")).toBe(10);
  const jump = (letter: string) => jumpTarget(letter, items);
  expect([jump("A"), jump("B"), jump("C"), jump("H"), jump("N")]).toEqual([
    at("B"),
    at("B"),
    at("H"),
    at("H"),
    at("T"),
  ]);
  expect(jump("X")).toBe(at("#"));
  expect(jump("Z")).toBe(at("#"));
  expect(jump("#")).toBe(at("#"));
  expect(jumpTarget("A", [])).toBeNull();
});

test("suggested people are the direct chats, newest first, up to a limit", () => {
  const rows = rowsOf([
    chatWith(1, 90, {
      title: "Tan family",
      kind: "group",
      lastEvent: message(90, { senderId: "wj" }),
    }),
    chatWith(2, 80, {
      title: "Mum",
      lastEvent: message(80, { senderId: "mum" }),
    }),
    chatWith(3, 70, { title: "Empty", lastEvent: null }),
    chatWith(4, 60, {
      title: "Dad",
      lastEvent: message(60, { senderId: "account" }),
    }),
  ]);
  const people = suggestedContacts(rows, 8);
  // A group is no one person, and an empty chat has no one; the user's own last message still counts.
  expect(people.map((person) => person.name)).toEqual(["Mum", "Dad"]);
  expect(people[0]).toMatchObject({
    source: "From WhatsApp",
    network: "whatsapp",
  });
  expect(suggestedContacts(rows, 1)).toHaveLength(1);
});

test("plans are placeholders until the owner sets them, and the store's name follows the platform", () => {
  expect(PLANS.map((plan) => plan.name)).toEqual(["Space", "Space Plus"]);
  expect(PLANS[1]!.features).toContain("Refine any suggestion with a prompt");
  expect(PLANS[0]!.features).not.toContain(
    "Refine any suggestion with a prompt",
  );
  expect(PLANS.flatMap((plan) => plan.features).join(" ")).toContain("[N]");
  expect(continueLabel(PLANS[1]!)).toBe("Continue with Space Plus");
  expect(billingNote("ios")).toBe(
    "Billed to you as the Space owner through the App Store. Cancel anytime.",
  );
  expect(billingNote("android")).toContain("Google Play");
  expect(restoreText("ios")).toBe(
    "No earlier purchase found for this Apple Account.",
  );
  expect(restoreText("android")).toContain("Google Account");
});

test("a member's row says who they are and offers only what the viewer's role allows", () => {
  const member = (
    id: string,
    role: "owner" | "admin" | "member",
    name: string | null = null,
  ) => ({
    memberTenantId: id,
    name,
    role,
    status: "ready" as const,
    joinedAt: 1,
  });
  const owner = { role: "owner", expired: false, selfId: "me" } as const;
  expect(memberRow(member("me", "owner", "Aisha"), owner)).toEqual({
    memberTenantId: "me",
    name: "You",
    subtitle: "Owner",
    makeRole: null,
    removable: false,
  });
  expect(memberRow(member("a", "admin", "Mei"), owner)).toMatchObject({
    name: "Mei",
    subtitle: "Admin",
    makeRole: "member",
    removable: true,
  });
  expect(memberRow(member("m", "member"), owner)).toMatchObject({
    name: "Unnamed member",
    makeRole: "admin",
    removable: true,
  });
  const admin = { role: "admin", expired: false, selfId: "me" } as const;
  expect(memberRow(member("m", "member"), admin)).toMatchObject({
    makeRole: null,
    removable: true,
  });
  expect(memberRow(member("a2", "admin"), admin).removable).toBe(false);
  const plain = { role: "member", expired: false, selfId: "me" } as const;
  expect(memberRow(member("m", "member"), plain).removable).toBe(false);
  // An expired Space cannot be changed.
  const expired = { role: "owner", expired: true, selfId: "me" } as const;
  expect(memberRow(member("m", "member"), expired)).toMatchObject({
    makeRole: null,
    removable: false,
  });
  expect(
    memberRow({ ...member("p", "member"), status: "provisioning" }, plain)
      .subtitle,
  ).toBe("Member · getting ready");
});

test("the wording says Space where the screens address a Space, never paid group", () => {
  const spoken = [
    accountText("unconfigured"),
    accountText("signed_out"),
    accountText("upgrade_required"),
    errorText(new Error("network")),
    deleteText("not_authorized"),
    memberChangeText("not_authorized"),
    spaceResultText({ kind: "create_failed", outcome: "entitlement_required" }),
    spaceResultText({ kind: "create_failed", outcome: "operation_conflict" }),
    spaceResultText({ kind: "create_failed", outcome: "capacity_exhausted" }),
    spaceResultText({ kind: "select_failed", outcome: "conflict" }),
    spaceResultText({
      kind: "select_failed",
      outcome: "device_not_registered",
    }),
    spaceResultText({ kind: "invite_failed", email: "mei@example.com" }),
  ];
  for (const line of spoken) {
    expect(line).not.toMatch(/paid group|this group|the group/iu);
    expect(line.length).toBeGreaterThan(0);
  }
  expect(
    spaceResultText({
      kind: "created",
      groupId: "g",
      invitations: [],
      link: null,
    }),
  ).toBe("");
  expect(
    spaceResultText({ kind: "create_failed", outcome: "entitlement_required" }),
  ).toBe("A Space needs an active subscription on this account.");
  // A failure after the Space exists says so, and that trying again finishes it.
  expect(
    spaceResultText({ kind: "select_failed", outcome: "conflict" }),
  ).toContain("Your Space was made: try again to finish.");
  expect(
    spaceResultText({ kind: "invite_failed", email: "mei@example.com" }),
  ).toBe(
    "Could not invite mei@example.com. Your Space was made: try again to finish.",
  );
  // A plan with no seat for the person (C134) says so instead of offering a try that cannot work.
  const full = spaceResultText({
    kind: "invite_failed",
    email: "mei@example.com",
    reason: "seat_limit",
  });
  expect(full).toContain("its plan has no seat for mei@example.com");
  expect(full).not.toContain("try again");
});

const app = (path: string) =>
  readFileSync(
    fileURLToPath(
      new URL(`../../../packages/client/messenger/${path}`, import.meta.url),
    ),
    "utf8",
  );

test("each route of the flow is a file of the nested stack under app/groups/new, importing its screen through the @/ alias, and the layout declares the sheet and the Space routes' bars", () => {
  const screens = {
    "index.tsx": "NewSpaceWelcomeScreen",
    "chats.tsx": "ChooseChatsScreen",
    "details.tsx": "SpaceDetailsScreen",
    "invite.tsx": "InviteMembersScreen",
    "plan.tsx": "SubscriptionScreen",
    "plans.tsx": "PlansScreen",
  };
  for (const [file, screen] of Object.entries(screens))
    expect(app(`app/groups/new/${file}`).trim()).toBe(
      `export { ${screen} as default } from "@/features/groups/screens/${screen}";`,
    );
  expect(app("app/groups/[id].tsx").trim()).toBe(
    'export { SpaceScreen as default } from "@/features/groups/screens/SpaceScreen";',
  );
  // The nested stack's own layout: the flow's bars, with the welcome under a step opened cold.
  expect(app("app/groups/new/_layout.tsx")).toContain(
    'export { FlowStack as default } from "@/features/groups/components/flow/FlowStack"',
  );
  expect(app("app/groups/new/_layout.tsx")).toContain(
    'unstable_settings = { initialRouteName: "index" }',
  );
  // The flat route files are gone, and no route file reaches into src by a relative path.
  for (const gone of [
    "new",
    "new-chats",
    "new-details",
    "new-invite",
    "new-plan",
    "plans",
  ])
    expect(
      existsSync(
        fileURLToPath(
          new URL(
            `../../../packages/client/messenger/app/groups/${gone}.tsx`,
            import.meta.url,
          ),
        ),
      ),
    ).toBe(false);
  const layout = app("app/_layout.tsx");
  expect(layout).toContain(
    '<Stack.Screen name="groups/new" options={flowPresentation(platform)} />',
  );
  expect(layout).toContain('name="groups/[id]"');
  expect(layout).toContain('name="join/[token]"');
  expect(layout).not.toContain("GROUP_SCREENS");
});

test("the @/ alias is declared once, in the messenger's tsconfig", () => {
  expect(app("tsconfig.json")).toContain('"paths": { "@/*": ["./src/*"] }');
});

test("Chats and Settings both open the new Space flow at its welcome", () => {
  expect(app("src/features/chats/screens/ChatsScreen.tsx")).toContain(
    'onNewGroup={() => router.push("/groups/new")}',
  );
  expect(
    app("src/features/account/components/settings/SpacesSection.tsx"),
  ).toContain('onNew={() => router.push("/groups/new")}');
  // The old dialog that made a Space by name is gone; joining one stays.
  expect(
    app("src/features/account/components/settings/SpacesSection.tsx"),
  ).not.toContain("useCreateGroup");
});
