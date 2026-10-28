import type { JoinGroupResult } from "@common/contracts/http/groups";
import { expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { inviteMessage } from "../../../packages/client/messenger/src/features/groups/invite-link";
import {
  joinViewState,
  pendingInvite,
  readyToJoin,
  runHeldJoin,
} from "../../../packages/client/messenger/src/features/groups/pending-invite";
import "./ui.support";
import { barButton, waitFor } from "./space-native.support";
import { feature } from "./chats.support";
import {
  draw,
  loadSource,
  mount,
  nodes,
  pressable,
  text,
  useThemeKind,
  type Node,
  type ThemeKind,
} from "./ui.support";

// Opening a Space invite link (P3-21): `telephone-computer://join/<token>` reaches the route `join/[token]`,
// which holds the token; the root joins once the phone is signed in and out of its first run, then opens the Space.

const JoinLinkView = await feature(
  "groups/components/join/JoinLinkView.tsx",
  "JoinLinkView",
);
const KINDS: ThemeKind[] = ["ios-glass", "ios-opaque", "android"];
const TOKEN = "Zz9_-".repeat(8) + "abc";
const OTHER = "Qq7_-".repeat(8) + "def";
const call = (node: r<Node>) => (node.props.onPress as () => void)();
const messenger = (path: string) =>
  fileURLToPath(
    new URL(`../../../packages/client/messenger/${path}`, import.meta.url),
  );

const joined: JoinGroupResult = {
  kind: "joined",
  groupId: "group-a",
  accessEpoch: 3,
};

test("the link the share sheet sends is the route the app registers, and the root joins what it holds", () => {
  expect(TOKEN).toHaveLength(43);
  // `telephone-computer://join/<token>`: its path is `join/[token]`, a flat route file.
  const link = /:\/\/(join)\/([A-Za-z0-9_-]+)$/u.exec(
    inviteMessage("Family", TOKEN),
  );
  expect(link?.slice(1)).toEqual(["join", TOKEN]);
  const route = readFileSync(messenger("app/join/[token].tsx"), "utf8");
  expect(route).toContain("JoinLinkScreen as default");
  expect(route).toContain('from "@/features/groups/screens/JoinLinkScreen"');
  // The layout registers the route with the native bar (title, and Close from the screen), and the join runs from it whichever screen is open.
  const layout = readFileSync(messenger("app/_layout.tsx"), "utf8");
  expect(layout).toContain('name="join/[token]"');
  expect(layout).toContain("<JoinPendingInvite />");
  expect(existsSync(messenger("app/join"))).toBe(true);
});

test("an opened link is held until the phone can use it: a token waits out the first run, then joins once", async () => {
  pendingInvite.dismiss();
  expect(pendingInvite.getState()).toEqual({ kind: "idle" });
  expect(readyToJoin(pendingInvite.getState(), false)).toBeNull();
  const heard: string[] = [];
  const stop = pendingInvite.subscribe(() =>
    heard.push(pendingInvite.getState().kind),
  );
  pendingInvite.hold(TOKEN);
  expect(pendingInvite.getState()).toEqual({ kind: "held", token: TOKEN });
  // In the first run the token stays held; out of it, it is the one to join with.
  expect(readyToJoin(pendingInvite.getState(), true)).toBeNull();
  expect(readyToJoin(pendingInvite.getState(), false)).toBe(TOKEN);
  // Holding the same token again changes nothing.
  pendingInvite.hold(TOKEN);

  const used: string[] = [];
  const opened = await runHeldJoin(
    async (token: string) => {
      used.push(token);
      // A link opened while a join is under way does not replace it.
      pendingInvite.hold(OTHER);
      expect(pendingInvite.getState()).toEqual({
        kind: "joining",
        token: TOKEN,
      });
      return joined;
    },
    () => undefined,
  );
  expect(opened).toBe("group-a");
  expect(used).toEqual([TOKEN]);
  expect(pendingInvite.getState()).toEqual({ kind: "idle" });
  // Nothing is held now, so nothing is joined twice.
  expect(
    await runHeldJoin(
      async () => joined,
      () => undefined,
    ),
  ).toBeNull();
  expect(heard).toEqual(["held", "joining", "idle"]);
  stop();
});

test('the join page keeps "Joining…" until the Spaces list holds the Space, so the Space opens on its real profile, and a refusal does not wait for it', async () => {
  pendingInvite.dismiss();
  pendingInvite.hold(TOKEN);
  let listedGroup = "";
  let release: () => void = () => undefined;
  const states: string[] = [];
  const stop = pendingInvite.subscribe(() =>
    states.push(pendingInvite.getState().kind),
  );
  const opened = runHeldJoin(
    async () => joined,
    () => undefined,
    (groupId: string) => {
      listedGroup = groupId;
      return new Promise<void>((resolve) => {
        release = resolve;
      });
    },
  );
  await Promise.resolve();
  await Promise.resolve();
  // The join answered and the list is being read: still joining, nothing to open yet.
  expect(listedGroup).toBe("group-a");
  expect(pendingInvite.getState().kind).toBe("joining");
  release();
  expect(await opened).toBe("group-a");
  expect(pendingInvite.getState()).toEqual({ kind: "idle" });
  // A link that no longer works never reads the list.
  pendingInvite.hold(TOKEN);
  let read = 0;
  await runHeldJoin(
    async () => ({ kind: "invalid_invitation" }),
    () => undefined,
    async () => {
      read += 1;
    },
  );
  expect(read).toBe(0);
  pendingInvite.dismiss();
  stop();
  expect(states).toContain("joining");
});

test("a link that no longer works, a busy service and a call that did not get through are each kept and said", async () => {
  const reported: unknown[] = [];
  const report = (error: unknown) => reported.push(error);
  pendingInvite.dismiss();
  pendingInvite.hold(TOKEN);
  expect(
    await runHeldJoin(async () => ({ kind: "invalid_invitation" }), report),
  ).toBeNull();
  expect(pendingInvite.getState()).toEqual({
    kind: "failed",
    token: TOKEN,
    reason: "invalid",
  });
  expect(joinViewState(TOKEN, pendingInvite.getState())).toBe("invalid");
  // A refused link is not tried again; a new tap on it is.
  pendingInvite.retry();
  expect(pendingInvite.getState().kind).toBe("failed");
  expect(readyToJoin(pendingInvite.getState(), false)).toBeNull();

  pendingInvite.hold(TOKEN);
  expect(
    await runHeldJoin(async () => ({ kind: "capacity_exhausted" }), report),
  ).toBeNull();
  expect(joinViewState(TOKEN, pendingInvite.getState())).toBe("busy");
  pendingInvite.retry();
  expect(pendingInvite.getState()).toEqual({ kind: "held", token: TOKEN });

  // A full Space (C134) is not a bad link: it is said apart, and tried again once the owner has made room.
  expect(
    await runHeldJoin(async () => ({ kind: "seat_limit" }), report),
  ).toBeNull();
  expect(pendingInvite.getState()).toEqual({
    kind: "failed",
    token: TOKEN,
    reason: "full",
  });
  expect(joinViewState(TOKEN, pendingInvite.getState())).toBe("full");
  pendingInvite.retry();
  expect(pendingInvite.getState()).toEqual({ kind: "held", token: TOKEN });

  const outage = new TypeError("Network request failed");
  expect(
    await runHeldJoin(async () => {
      throw outage;
    }, report),
  ).toBeNull();
  expect(reported).toEqual([outage]);
  expect(pendingInvite.getState()).toEqual({
    kind: "failed",
    token: TOKEN,
    reason: "error",
  });
  expect(joinViewState(TOKEN, pendingInvite.getState())).toBe("error");
  // The token is kept for another try, which can work.
  pendingInvite.retry();
  expect(readyToJoin(pendingInvite.getState(), false)).toBe(TOKEN);
  expect(await runHeldJoin(async () => joined, report)).toBe("group-a");
  // Letting go clears a failure.
  pendingInvite.hold(OTHER);
  pendingInvite.dismiss();
  expect(pendingInvite.getState()).toEqual({ kind: "idle" });
});

test("the join screen says joining until the join answers, and a link without a token is not a link", () => {
  pendingInvite.dismiss();
  expect(joinViewState(null, { kind: "idle" })).toBe("not_a_link");
  expect(joinViewState(TOKEN, { kind: "idle" })).toBe("joining");
  expect(joinViewState(TOKEN, { kind: "held", token: TOKEN })).toBe("joining");
  expect(joinViewState(TOKEN, { kind: "joining", token: TOKEN })).toBe(
    "joining",
  );
  // A stale failure does not show on a route with no token.
  expect(
    joinViewState(null, { kind: "failed", token: TOKEN, reason: "busy" }),
  ).toBe("not_a_link");
});

function view(state: string) {
  const calls: string[] = [];
  const tree = draw(JoinLinkView, {
    state,
    onRetry: () => calls.push("retry"),
    onChats: () => calls.push("chats"),
    onClose: () => calls.push("close"),
  });
  return { calls, tree };
}

test("while it joins the page waits with nothing to press; a refused link goes to Chats; a busy service, a full Space or a lost call can try again; Close always leaves for Chats", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const joining = view("joining");
    expect(text(joining.tree)).toContain("Joining the Space…");
    expect(nodes(joining.tree, "Pressable")).toHaveLength(0);
    // The kit's waiting empty state shows it is working, and Close is in the bar: a link opened
    // cold has nothing to go back to.
    expect(waitFor(joining.tree, "Joining the Space…")).toHaveLength(1);
    expect(waitFor(view("busy").tree, "Joining the Space…")).toHaveLength(0);
    // The rig reads iOS's toolbar; Android's toolbar is the route's own.
    const ios = kind !== "android";
    if (ios) {
      call(barButton(joining.tree, "Close"));
      expect(joining.calls).toEqual(["close"]);
    }

    for (const state of ["invalid", "not_a_link"]) {
      const refused = view(state);
      expect(
        nodes(refused.tree, "Pressable").map(
          (node) => node.props.accessibilityLabel,
        ),
      ).toEqual(["Go to Chats"]);
      call(pressable(refused.tree, "Go to Chats"));
      expect(refused.calls).toEqual(["chats"]);
    }
    expect(text(view("invalid").tree)).toContain("This link no longer works");
    expect(text(view("invalid").tree)).toContain(
      "Ask the person who sent it for a new one.",
    );
    expect(text(view("not_a_link").tree)).toContain(
      "This is not a Space invite link.",
    );

    for (const state of ["busy", "full", "error"]) {
      const again = view(state);
      expect(
        nodes(again.tree, "Pressable").map(
          (node) => node.props.accessibilityLabel,
        ),
      ).toEqual(["Try again"]);
      call(pressable(again.tree, "Try again"));
      if (ios) call(barButton(again.tree, "Close"));
      expect(again.calls).toEqual(ios ? ["retry", "close"] : ["retry"]);
    }
    expect(text(view("busy").tree)).toContain(
      "The Space service is busy. Try again shortly.",
    );
    expect(text(view("error").tree)).toContain("Could not join the Space");
    expect(text(view("error").tree)).toContain(
      "Check your connection and try again.",
    );
    expect(text(view("full").tree)).toContain("This Space is full");
    expect(text(view("full").tree)).toContain(
      "Ask its owner to make room or upgrade the plan, then try again.",
    );
  }
});

test("an account that cannot be read ends the join's wait: the held link fails with Try again, and trying again holds it again (JN2)", async () => {
  const useJoinUnreachable = (await loadSource(
    "features/groups/hooks/useJoinUnreachable.ts",
    "useJoinUnreachable",
  )) as unknown as (unreachable: boolean) => void;
  const Probe = (props: r<Record<string, unknown>>) => {
    useJoinUnreachable(props.unreachable === true);
    return null;
  };
  pendingInvite.dismiss();
  pendingInvite.hold(TOKEN);
  // The account is being read: the link stays held, the page says it is joining.
  const probe = mount(Probe, { unreachable: false });
  probe.flush();
  expect(joinViewState(TOKEN, pendingInvite.getState())).toBe("joining");
  // The read failed and none is under way: the page says so, with the answer that offers Try again.
  probe.update({ unreachable: true });
  probe.flush();
  expect(pendingInvite.getState()).toEqual({
    kind: "failed",
    token: TOKEN,
    reason: "error",
  });
  expect(joinViewState(TOKEN, pendingInvite.getState())).toBe("error");
  for (const kind of KINDS) {
    useThemeKind(kind);
    const view = draw(JoinLinkView, {
      state: "error",
      onRetry: () => pendingInvite.retry(),
      onChats: () => undefined,
      onClose: () => undefined,
    });
    expect(text(view)).toContain("Could not join the Space");
    call(pressable(view, "Try again"));
    expect(pendingInvite.getState()).toEqual({ kind: "held", token: TOKEN });
  }
  // The read is under way again: the link stays held. Another read that fails says so again.
  probe.update({ unreachable: false });
  probe.flush();
  expect(pendingInvite.getState().kind).toBe("held");
  probe.update({ unreachable: true });
  probe.flush();
  expect(pendingInvite.getState().kind).toBe("failed");
  // A link that is already joining is not failed by a late failed read.
  pendingInvite.retry();
  expect(pendingInvite.start()).toBe(TOKEN);
  probe.update({ unreachable: false });
  probe.flush();
  probe.update({ unreachable: true });
  probe.flush();
  expect(pendingInvite.getState().kind).toBe("joining");
  pendingInvite.dismiss();
});
