import { expect, mock, test } from "bun:test";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { ApiError } from "../../../packages/client/messenger/src/api/client";
import {
  deviceErrorText,
  deviceName,
  readDevicesPage,
  revokeDevice,
  revokeQuestion,
  revokeText,
  type Device,
  type RevokeOutcome,
} from "../../../packages/client/messenger/src/features/account/devices";
import { ORIGIN, scriptedClient } from "./api.support";

// React Native does not load outside the app; the render-only rows are called down to host elements.
const source = (path: string) =>
  fileURLToPath(
    new URL(`../../../packages/client/messenger/src/${path}`, import.meta.url),
  );
const formFile = source("features/account/components/Form.tsx");
await mock.module(
  realpathSync(Bun.resolveSync("react-native", formFile)),
  () => ({
    View: "View",
    Text: "Text",
    Pressable: "Pressable",
    ScrollView: "ScrollView",
    TextInput: "TextInput",
    StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 1 },
  }),
);
// Loaded by path: the root typecheck does not compile the app's TSX.
type Component = (props: r<Record<string, unknown>>) => unknown;
const { ConfirmAction } = (await import(formFile)) as {
  ConfirmAction: Component;
};

type Node = { type: unknown; props: Record<string, unknown> };

function isNode(value: unknown): value is Node {
  return typeof value === "object" && value !== null && "props" in value;
}

function render(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(render);
  if (!isNode(value)) return value;
  if (typeof value.type === "function")
    return render((value.type as (props: unknown) => unknown)(value.props));
  return {
    type: value.type,
    props: { ...value.props, children: render(value.props.children) },
  };
}

function nodes(value: unknown, type: string): Node[] {
  if (Array.isArray(value))
    return value.flatMap((item: unknown) => nodes(item, type));
  if (!isNode(value)) return [];
  return [
    ...(value.type === type ? [value] : []),
    ...nodes(value.props.children, type),
  ];
}

function text(value: unknown): string {
  if (typeof value === "string" || typeof value === "number")
    return String(value);
  if (Array.isArray(value)) return value.map(text).join("");
  return isNode(value) ? text(value.props.children) : "";
}

function buttons(value: unknown): string[] {
  return nodes(value, "Pressable").map((node: r<Node>) => text(node));
}

function press(value: unknown, label: string): void {
  const button = nodes(value, "Pressable").find(
    (node: r<Node>) => text(node) === label,
  );
  if (button === undefined) throw new Error(`No button ${label}`);
  (button.props.onPress as () => void)();
}

const phone: Device = { deviceId: "device-1", createdAt: 1000, current: true };
const tablet: Device = {
  deviceId: "device/2",
  createdAt: 2000,
  current: false,
};

function json(body: unknown, status = 200) {
  return Response.json(body, { status });
}

test("device pages keep the declared fields and continue after the last device", async () => {
  const { client, sent } = scriptedClient((url) =>
    url.searchParams.has("after")
      ? json({ kind: "devices", items: [{ ...tablet }], next: null })
      : json({
          kind: "devices",
          items: [{ ...phone, model: "undeclared" }],
          next: phone.deviceId,
        }),
  );
  expect(await readDevicesPage(client, null)).toEqual({
    items: [phone],
    next: phone.deviceId,
  });
  expect(await readDevicesPage(client, phone.deviceId)).toEqual({
    items: [tablet],
    next: null,
  });
  expect(sent.map((request) => [request.method, request.url])).toEqual([
    ["GET", `${ORIGIN}/v2/devices?limit=100`],
    ["GET", `${ORIGIN}/v2/devices?limit=100&after=device-1`],
  ]);
  const signedOut = scriptedClient(() =>
    json({ kind: "unauthenticated" }, 401),
  );
  const failure = await readDevicesPage(signedOut.client, null).catch(
    (error: unknown) => error,
  );
  expect(failure).toBeInstanceOf(Error);
  expect(deviceErrorText(failure)).toBe("Your session ended. Sign in again.");
  expect(deviceErrorText(new Error("offline"))).toBe(
    "Could not reach the account service. Try again.",
  );
});

test("revoking answers each kind, and a session that already ended reads as signed out", async () => {
  const answers = [
    json({ kind: "revoked" }),
    json({ kind: "existing" }),
    json({ kind: "unknown_device" }, 404),
    json({ kind: "unauthenticated" }, 401),
  ];
  const { client, sent } = scriptedClient(() => answers.shift()!);
  const forgotten: string[] = [];
  const local = {
    forgetSession: async () => {
      forgotten.push("session");
    },
    forgetInstallation: async () => {
      forgotten.push("installation");
    },
  };
  const outcomes: RevokeOutcome[] = [];
  for (let index = 0; index < 4; index++)
    outcomes.push(await revokeDevice(client, tablet, local));
  // Revoking another device forgets nothing on this phone.
  expect(forgotten).toEqual([]);
  expect(outcomes).toEqual([
    "revoked",
    "existing",
    "unknown_device",
    "signed_out",
  ]);
  expect(sent[0]).toEqual({
    url: `${ORIGIN}/v2/devices/device%2F2`,
    method: "DELETE",
    body: undefined,
  });
  expect(outcomes.map(revokeText)).toEqual([
    "",
    "",
    "This device is not on your account any more.",
    "Your session ended. Sign in again.",
  ]);
  const newer = scriptedClient(() => json({ kind: "device_moved" }));
  expect(
    await revokeDevice(newer.client, tablet, local).catch(
      (error: unknown) => error,
    ),
  ).toBeInstanceOf(ApiError);
  // Revoking this phone forgets its session and its installation id, so signing in again registers anew.
  const self = scriptedClient(() => json({ kind: "revoked" }));
  expect(await revokeDevice(self.client, phone, local)).toBe("revoked");
  expect(forgotten.sort()).toEqual(["installation", "session"]);
});

test("revoking asks first: the action shows the question with confirm and cancel", () => {
  const calls: string[] = [];
  const action = (device: Device, asking: boolean) =>
    render(
      ConfirmAction({
        label: device.current ? "Revoke this phone" : "Revoke",
        question: revokeQuestion(device),
        confirmLabel: "Revoke device",
        asking,
        onAsk: () => calls.push("ask"),
        onCancel: () => calls.push("cancel"),
        onConfirm: () => calls.push("revoke"),
      }),
    );
  const idle = action(phone, false);
  expect(buttons(idle)).toEqual(["Revoke this phone"]);
  expect(text(idle)).not.toContain(revokeQuestion(phone));
  press(idle, "Revoke this phone");
  const asking = action(phone, true);
  expect(text(asking)).toContain(
    "Revoke this phone? It is signed out and stops sharing chats with paid groups.",
  );
  expect(buttons(asking)).toEqual(["Revoke device", "Cancel"]);
  press(asking, "Cancel");
  press(asking, "Revoke device");
  expect(calls).toEqual(["ask", "cancel", "revoke"]);
  expect(text(action(tablet, true))).toContain("Revoke this device?");
  expect(deviceName(phone, String)).toBe("This phone");
  expect(deviceName(tablet, (ms: number) => `at ${ms}`)).toBe(
    "Phone added at 2000",
  );
});
