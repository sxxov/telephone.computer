import { expect, test } from "bun:test";
import { statusOf } from "../../../packages/client/messenger/src/features/connections/meta-steps";
import {
  pageAllowed,
  pageHost,
  signedInPage,
} from "../../../packages/client/messenger/src/features/connections/meta-web";

// The pure parts of the Instagram and Messenger sign-in on the provider's own
// page (NU-13): which addresses the window may open, which one means signed
// in, and how the connector's step becomes the sign-in's status.

// The connector's own finish patterns (mautrix-meta v0.2609.0), with the
// addresses the Go test checks them against: both engines read them alike.
const INSTAGRAM =
  "^https://www\\.instagram\\.com/(?:direct/(?:inbox/|t/[0-9]+/)?)?(?:\\?.*)?$";
const MESSENGER =
  "^https://www\\.messenger\\.com/(?:e2ee/)?(?:t/[0-9]+/?)?(?:\\?.*)?$";

test("the connector's finish patterns accept the signed-in addresses and not the sign-in ones", () => {
  const cases: [string, string[], string[]][] = [
    [
      INSTAGRAM,
      [
        "https://www.instagram.com/",
        "https://www.instagram.com/?next=%2F",
        "https://www.instagram.com/direct/inbox/",
        "https://www.instagram.com/direct/t/1234/",
      ],
      [
        "https://www.instagram.com/accounts/login/",
        "https://www.instagram.com/accounts/login/two_factor",
        "https://www.facebook.com/",
        "https://www.instagram.com.evil.test/",
      ],
    ],
    [
      MESSENGER,
      [
        "https://www.messenger.com/",
        "https://www.messenger.com/t/1234/",
        "https://www.messenger.com/e2ee/t/1234",
        "https://www.messenger.com/?x=1",
      ],
      [
        "https://www.messenger.com/login/",
        "https://www.facebook.com/login/",
        "https://www.messenger.com.evil.test/",
      ],
    ],
  ];
  for (const [finishedPattern, finished, signingIn] of cases) {
    for (const address of finished)
      expect(signedInPage(address, { finishedPattern }), address).toBe(true);
    for (const address of signingIn)
      expect(signedInPage(address, { finishedPattern }), address).toBe(false);
  }
  // A pattern this engine cannot read finishes nothing; the person finishes with Done.
  expect(signedInPage("https://a.test/", { finishedPattern: "(" })).toBe(false);
});

test("an address has a host only when it is plain https", () => {
  expect(pageHost("https://WWW.Instagram.com/accounts/login/")).toBe(
    "www.instagram.com",
  );
  expect(pageHost("https://www.instagram.com:443/")).toBe("www.instagram.com");
  expect(pageHost("https://www.instagram.com?x=1")).toBe("www.instagram.com");
  for (const address of [
    "http://www.instagram.com/",
    "https://user@www.instagram.com/",
    "https://www.instagram.com:8443/",
    "https://www.instagram.com@evil.test/",
    "javascript:alert(1)",
    "//www.instagram.com/",
    "about:blank",
    "",
  ])
    expect(pageHost(address), address).toBeNull();
  expect(pageAllowed("https://www.instagram.com/", [])).toBe(false);
  expect(pageAllowed("https://notinstagram.com/", ["instagram.com"])).toBe(
    false,
  );
});

const envelope = {
  network: "instagram",
  connectionId: "connection-a",
  generation: "generation-a",
  attemptId: "attempt-a",
} as const;

const web = {
  url: "https://www.instagram.com/accounts/login/",
  finishedPattern: INSTAGRAM,
  domains: ["instagram.com", "facebook.com"],
};

test("the connector's step becomes the sign-in's status, one shape per status", () => {
  expect(statusOf({ ...envelope, status: "starting" })).toEqual({
    version: 1,
    ...envelope,
    status: "starting",
  });
  expect(
    statusOf({
      ...envelope,
      status: "web_login_required",
      stepToken: "step-a",
      web,
      notice: "not_signed_in",
    }),
  ).toEqual({
    version: 1,
    ...envelope,
    status: "web_login_required",
    stepToken: "step-a",
    web,
    notice: "not_signed_in",
  });
  expect(
    statusOf({ ...envelope, status: "linked", accountId: "account-a" }),
  ).toMatchObject({ status: "linked", accountId: "account-a" });
  expect(
    statusOf({ ...envelope, status: "failed", code: "checkpoint" }),
  ).toMatchObject({ status: "failed", code: "checkpoint" });
  expect(
    statusOf({
      ...envelope,
      network: "facebook_messenger",
      status: "cancelled",
    }),
  ).toMatchObject({ network: "facebook_messenger", status: "cancelled" });
});

test("a page step without its page or its token is a failed read, not a blank window", () => {
  const page = { ...envelope, status: "web_login_required" } as const;
  expect(() => statusOf({ ...page, stepToken: "step-a" })).toThrow();
  expect(() => statusOf({ ...page, web })).toThrow();
  expect(() =>
    statusOf({
      ...page,
      stepToken: "step-a",
      web: { ...web, url: "http://a.test/" },
    }),
  ).toThrow();
});
