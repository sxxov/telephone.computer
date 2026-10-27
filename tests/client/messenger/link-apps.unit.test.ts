import { expect, test } from "bun:test";
import type { MetaLoginStatus } from "@common/contracts/connector";
import type { SourceNetwork } from "@common/contracts/source";
import {
  appRows,
  linkAppsAction,
  LINK_ROUTES,
} from "../../../packages/client/messenger/src/features/connections/link-apps";
import { linkingAvailable } from "../../../packages/client/messenger/src/features/connections/meta-availability";
import { metaCopy } from "../../../packages/client/messenger/src/features/connections/meta-copy";
import type { MetaLoginState } from "../../../packages/client/messenger/src/features/connections/meta-login";
import { metaStage } from "../../../packages/client/messenger/src/features/connections/meta-stage";

// "Link Your Chat Apps" and the Instagram and Messenger screens (UI-08).

const none = new Set<SourceNetwork>();

test("the list has the three apps in the design's order, each with how it is linked (an unavailable one too: its status is the row's end), and Link goes to its own route", () => {
  const rows = appRows(none);
  expect(rows.map((row) => row.name)).toEqual([
    "WhatsApp",
    "Instagram",
    "Messenger",
  ]);
  expect(rows.map((row) => row.detail)).toEqual([
    "Phone number and a pairing code",
    "Sign in with Instagram",
    "Sign in with Facebook",
  ]);
  expect(LINK_ROUTES).toEqual({
    whatsapp: "/onboarding/whatsapp",
    instagram: "/onboarding/instagram",
    facebook_messenger: "/onboarding/messenger",
  });
});

test("an app with a linked account reads Linked; Messenger stays gated until the owner's check, and its row is ready behind the gate", () => {
  const rows = appRows(
    new Set<SourceNetwork>(["whatsapp", "facebook_messenger"]),
  );
  expect(rows.map((row) => row.state)).toEqual([
    "linked",
    "available",
    "linked",
  ]);
  expect(appRows(none).map((row) => row.state)).toEqual([
    "available",
    "available",
    "unavailable",
  ]);
  expect(linkingAvailable("whatsapp")).toBe(true);
  expect(linkingAvailable("instagram")).toBe(true);
  expect(linkingAvailable("facebook_messenger")).toBe(false);
  // With the gate off, as the owner will turn it, Messenger links like Instagram, from its own page (NU-13).
  expect(linkingAvailable("facebook_messenger", true)).toBe(true);
  const open = appRows(none, true);
  expect(open.map((row) => row.state)).toEqual([
    "available",
    "available",
    "available",
  ]);
  expect(open.map((row) => row.detail)).toEqual([
    "Phone number and a pairing code",
    "Sign in with Instagram",
    "Sign in with Facebook",
  ]);
  expect(
    appRows(new Set<SourceNetwork>(["facebook_messenger"]), true)[2]?.state,
  ).toBe("linked");
});

test("in the first run Continue waits for one linked app; from Settings the button only closes the screen", () => {
  expect(linkAppsAction(0, true)).toEqual({
    label: "Link an app to continue",
    enabled: false,
  });
  expect(linkAppsAction(1, true)).toEqual({ label: "Continue", enabled: true });
  expect(linkAppsAction(3, true)).toEqual({ label: "Continue", enabled: true });
  expect(linkAppsAction(0, false)).toEqual({ label: "Done", enabled: true });
  expect(linkAppsAction(2, false)).toEqual({ label: "Done", enabled: true });
});

const envelope = (network: "instagram" | "facebook_messenger") =>
  ({
    version: 1,
    connectionId: "connection-a",
    generation: "generation-a",
    network,
    attemptId: "attempt-a",
  }) as const;

function login(
  network: "instagram" | "facebook_messenger" | null,
  status: object | null,
  rest: Partial<MetaLoginState> = {},
): MetaLoginState {
  return {
    network,
    status:
      status === null || network === null
        ? null
        : ({ ...envelope(network), ...status } as unknown as MetaLoginStatus),
    busy: false,
    error: "",
    ...rest,
  };
}

const webStep = {
  status: "web_login_required",
  stepToken: "step-a",
  web: {
    url: "https://www.instagram.com/accounts/login/",
    finishedPattern: "^https://www\\.instagram\\.com/",
    domains: ["instagram.com", "facebook.com"],
  },
};

test("the screen shows what signing in does before any sign-in has started, and for a network whose last attempt ended", () => {
  expect(metaStage(login(null, null), "instagram")).toEqual({ kind: "intro" });
  expect(
    metaStage(
      login("facebook_messenger", { status: "linked", accountId: "a" }),
      "instagram",
    ),
  ).toEqual({ kind: "intro" });
});

test("the sign-in moves through working, the provider's page, and linked", () => {
  expect(
    metaStage(login("instagram", null, { busy: true }), "instagram"),
  ).toEqual({ kind: "working" });
  for (const status of ["starting", "cancelling"])
    expect(metaStage(login("instagram", { status }), "instagram")).toEqual({
      kind: "working",
    });
  const page = metaStage(login("instagram", webStep), "instagram");
  expect(page.kind).toBe("web");
  expect(page).toMatchObject({
    step: { stepToken: "step-a", web: { url: webStep.web.url } },
  });
  expect(
    metaStage(
      login("instagram", { status: "linked", accountId: "a" }),
      "instagram",
    ),
  ).toEqual({ kind: "linked" });
});

test("a sign-in that ended says why in words, not in the connector's codes", () => {
  const ended = (status: object) =>
    metaStage(login("instagram", status), "instagram");
  expect(ended({ status: "cancelled" })).toEqual({
    kind: "ended",
    message: "The sign-in was cancelled.",
  });
  const codes = [
    "source_login_failed",
    "unsupported_auth_step",
    "checkpoint",
    "rate_limited",
    "source_timeout",
    "source_disconnected",
  ];
  const messages = codes.map((code) => {
    const stage = ended({ status: "failed", code });
    expect(stage.kind).toBe("ended");
    return (stage as { message: string }).message;
  });
  expect(new Set(messages).size).toBe(codes.length);
  for (const [index, message] of messages.entries())
    expect(message).not.toContain(codes[index]!);
  expect(messages[0]).toContain("Instagram");
  // A checkpoint sends the person to the official app first, and does not ask for another try at once.
  expect(messages[2]).toContain("Open it");
  expect(
    (
      metaStage(
        login("facebook_messenger", { status: "failed", code: "rate_limited" }),
        "facebook_messenger",
      ) as { message: string }
    ).message,
  ).toContain("Messenger");
  expect(
    metaStage(
      login("instagram", null, { error: "This sign-in could not start" }),
      "instagram",
    ),
  ).toEqual({ kind: "ended", message: "This sign-in could not start" });
});

test("a sign-in for the other network that has not ended holds this screen; one that has ended does not", () => {
  expect(metaStage(login("instagram", webStep), "facebook_messenger")).toEqual({
    kind: "other",
  });
  expect(
    metaStage(login("instagram", { status: "starting" }), "facebook_messenger"),
  ).toEqual({ kind: "other" });
  expect(
    metaStage(
      login("instagram", { status: "cancelled" }),
      "facebook_messenger",
    ),
  ).toEqual({ kind: "intro" });
});

test("each network's words: Instagram signs in with Instagram, Messenger with Facebook, and both keep the privacy facts and the consent", () => {
  const instagram = metaCopy("instagram");
  const messenger = metaCopy("facebook_messenger");
  expect(instagram.name).toBe("Instagram");
  expect(instagram.button).toBe("Continue with Instagram");
  expect(messenger.name).toBe("Messenger");
  expect(messenger.button).toBe("Continue with Facebook");
  expect(instagram.subtitle).toBe(
    "You sign in on Instagram's own page, in a secure window, then come back here.",
  );
  expect(messenger.subtitle).toContain("Facebook's own page");
  for (const copy of [instagram, messenger]) {
    expect(copy.facts.map((fact) => fact.title)).toEqual([
      "Opens in a secure window on this phone",
      "Only a sign-in token stays on this phone",
      "Memories come only from chats you choose",
    ]);
    expect(copy.consent).toEqual({
      title: "telephone.computer is asking to link this account.",
      permissions: [
        "Read your messages, on this phone",
        "Send a message only when you tap Send",
      ],
    });
    expect(copy.subtitle.length).toBeLessThan(110);
  }
});
