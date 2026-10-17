import { expect, mock, test } from "bun:test";
import type { WhatsAppLoginStatus } from "@common/contracts/connector";
import { WHATSAPP_PAIRING_CODE_DISPLAY_MS } from "@common/contracts/limits";
import { fileURLToPath } from "node:url";
import { PAIRING_CODE_REQUEST_BUDGET_MS } from "../../../packages/client/messenger/src/limits";
import {
  codeView,
  countdownText,
  requestWhatsAppCode,
} from "../../../packages/client/messenger/src/features/connections/whatsapp-stages";
import "./first-run-ui.support";
import {
  base,
  fakeClock,
  loginWith,
  scriptedRuntime,
} from "./whatsapp-login.support";
import {
  draw,
  env,
  loadSource,
  nodes,
  pressable,
  symbols,
  text,
  useThemeKind,
  type Node,
} from "./ui.support";

// Every wait of the WhatsApp link ends in a reason and a fix on the page
// (C131, NU-12). Each state here is made by the real login, on timers the test
// moves, and then drawn: the screen shows what FT-07's budgets decided.

const source = (path: string) =>
  fileURLToPath(
    new URL(`../../../packages/client/messenger/src/${path}`, import.meta.url),
  );
// Copy code reads the clipboard through a mutation; here it is a row button that copies nothing.
await mock.module(
  source("features/connections/components/copy-code.ts"),
  () => ({
    useCopyCode: () => ({ label: "Copy code", icon: "copy", onPress: noop }),
  }),
);
const WhatsAppCodeStage = await loadSource(
  "features/connections/components/WhatsAppCodeStage.tsx",
  "WhatsAppCodeStage",
);

const noop = () => undefined;
const NUMBER = "+60123456789";
const CODE = "K7Q2-9XMB";
const phone = { ...base, status: "phone_number_required" } as const;
const ready = {
  ...base,
  status: "pairing_code_ready",
  pairingCode: CODE,
} as const;

/** Lets the login's pending promises run. */
const settle = () => Bun.sleep(0);

const pressed: string[] = [];
const stage = (view: unknown) =>
  draw(WhatsAppCodeStage, {
    view,
    onBack: () => pressed.push("back"),
    onOpenWhatsApp: () => pressed.push("open"),
    onNewCode: () => pressed.push("new"),
    onOpenSettings: () => pressed.push("settings"),
    onContinue: () => pressed.push("continue"),
  });

const call = (node: r<Node>) => (node.props.onPress as () => void)();

/** A login that asked for a code and got the steps given, then holds the next one. */
async function asking(steps: readonly (WhatsAppLoginStatus | Error)[]) {
  const timers = fakeClock();
  const { runtime } = scriptedRuntime(steps, null, { hold: true });
  const { login } = loginWith(runtime, undefined, undefined, timers);
  void requestWhatsAppCode(login, NUMBER);
  await settle();
  return { login, timers };
}

test("while the code is asked for the page waits on the system spinner, with the button held", async () => {
  const { login, timers } = await asking([phone]);
  for (const kind of ["ios", "android"] as const) {
    useThemeKind(kind);
    const view = codeView(login.getState(), true, timers.now());
    expect(view.kind).toBe("requesting");
    const tree = stage(view);
    expect(text(tree)).toContain("Asking WhatsApp for your code…");
    expect(
      nodes(tree, "ProgressView").length +
        nodes(tree, "CircularProgress").length,
    ).toBe(1);
    expect(nodes(tree, "Pressable").at(-1)?.props.accessibilityState).toEqual({
      disabled: true,
    });
  }
});

test("a request WhatsApp never answers ends at its budget, and the page says it did not answer, what to check, and offers a new code", async () => {
  const { login, timers } = await asking([phone]);
  timers.advance(PAIRING_CODE_REQUEST_BUDGET_MS);
  await settle();
  const view = codeView(login.getState(), false, timers.now());
  expect(view).toMatchObject({ kind: "failed", code: "source_no_answer" });
  for (const kind of ["ios", "android"] as const) {
    useThemeKind(kind);
    pressed.length = 0;
    const tree = stage(view);
    expect(text(tree)).toContain("WhatsApp could not link");
    expect(text(tree)).toContain(
      "WhatsApp did not answer in time. Check your connection and try again.",
    );
    // No spinner is left: the wait ended.
    expect(nodes(tree, "ProgressView")).toHaveLength(0);
    expect(nodes(tree, "CircularProgress")).toHaveLength(0);
    const button = nodes(tree, "Pressable").at(-1)!;
    expect(button.props.accessibilityLabel).toBe("Get a new code");
    call(button);
    expect(pressed).toEqual(["new"]);
  }
});

test("the countdown follows the deadline the login settled, and at zero the page says the code expired and offers a new one", async () => {
  useThemeKind("ios");
  const { login, timers } = await asking([phone, ready]);
  const shownFor = (elapsed: number) => {
    timers.advance(elapsed);
    return codeView(login.getState(), false, timers.now());
  };
  expect(login.getState().codeExpiresAt).toBe(
    timers.now() + WHATSAPP_PAIRING_CODE_DISPLAY_MS,
  );
  const early = shownFor(19_000);
  expect(early).toMatchObject({
    kind: "waiting",
    remainingMs: WHATSAPP_PAIRING_CODE_DISPLAY_MS - 19_000,
  });
  const waiting = stage(early);
  expect(text(waiting)).toContain(
    countdownText(WHATSAPP_PAIRING_CODE_DISPLAY_MS - 19_000),
  );
  expect(text(waiting)).toContain("Waiting for WhatsApp…");
  expect(nodes(waiting, "ProgressView")).toHaveLength(1);
  // The deadline arrives: the attempt ends there, with the countdown at zero.
  timers.advance(WHATSAPP_PAIRING_CODE_DISPLAY_MS - 19_000);
  await settle();
  const view = codeView(login.getState(), false, timers.now());
  expect(view.kind).toBe("expired");
  pressed.length = 0;
  const expired = stage(view);
  expect(text(expired)).toContain("This code has expired");
  expect(text(expired)).toContain("Get a new code and enter it in WhatsApp.");
  expect(text(expired)).not.toContain(CODE);
  call(nodes(expired, "Pressable").at(-1)!);
  expect(pressed).toEqual(["new"]);
});

test("the refusal to link over a WhatsApp already on the phone leads to Settings, where it is unlinked, with a new try after", async () => {
  const refusal = new Error("WhatsApp account relinking requires review");
  const timers = fakeClock();
  const { runtime } = scriptedRuntime([]);
  const { login } = loginWith(
    { ...runtime, start: () => Promise.reject(refusal) },
    undefined,
    undefined,
    timers,
  );
  await requestWhatsAppCode(login, NUMBER);
  const view = codeView(login.getState(), false, timers.now());
  expect(view).toMatchObject({
    kind: "failed",
    code: "relink_requires_unlink",
    message: "Unlink WhatsApp first, then link it again.",
  });
  for (const kind of ["ios", "android"] as const) {
    useThemeKind(kind);
    pressed.length = 0;
    const tree = stage(view);
    expect(text(tree)).toContain("WhatsApp is already linked on this phone");
    expect(text(tree)).toContain("Unlink WhatsApp first, then link it again.");
    const labels = nodes(tree, "Pressable").map(
      (node) => node.props.accessibilityLabel,
    );
    expect(labels.slice(-2)).toEqual(["Try again", "Open Settings"]);
    call(pressable(tree, "Open Settings"));
    call(pressable(tree, "Try again"));
    expect(pressed).toEqual(["settings", "new"]);
  }
});

test("a connector that closes the login on its own clock is the same expiry, and one that fails says so in its own words", async () => {
  useThemeKind("ios");
  const timeout = await asking([
    phone,
    ready,
    { ...base, status: "failed", code: "source_timeout" },
  ]);
  timeout.timers.advance(1_000);
  await settle();
  expect(
    codeView(timeout.login.getState(), false, timeout.timers.now()).kind,
  ).toBe("expired");
  const limited = await asking([
    phone,
    { ...base, status: "failed", code: "rate_limited" },
  ]);
  await settle();
  const tree = stage(
    codeView(limited.login.getState(), false, limited.timers.now()),
  );
  expect(text(tree)).toContain(
    "WhatsApp says there were too many attempts. Try again later.",
  );
  // Where the code was, nothing lingers: no code, no countdown, no copy button.
  expect(text(tree)).not.toContain("Expires in");
  expect(() => pressable(tree, "Copy code")).toThrow();
  expect(symbols(tree, "timer")).toHaveLength(0);
  expect(env.theme.platform).toBe("ios");
});
