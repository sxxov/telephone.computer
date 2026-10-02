import {
  LocalPreparationCursor,
  type LocalPaidPreparationResult,
} from "@telephone/contracts/connector";
import {
  CanonicalChatRef,
  canonicalChatKey,
  OpaqueId,
  SafeNonnegativeRevision,
} from "@telephone/contracts/source";

import {
  readWhatsAppPreparationLink,
  preparePaidChatWindow,
  type LinkedLocalAccount,
} from "../connectors/runtime";
import {
  readControlMe,
  registerIngestDevice,
  registerIngestSourceLink,
  type CookieClient,
} from "./control";
import { getInstallationId } from "./installation";

export interface PaidChatPreparationInput {
  origin: string;
  actorId: string;
  sessionId: string;
  account: LinkedLocalAccount;
  chat: CanonicalChatRef;
  groupId: string;
  expectedAccessRevision: number;
  expectedRuleRevision: number;
  selectionMode: "all" | "explicit";
  expectedAfterSequence: string;
}

export async function preparePaidChat(
  client: r<CookieClient>,
  proposed: r<PaidChatPreparationInput>,
  signal: r<AbortSignal>,
  isCurrent: r<() => boolean>,
): Promise<LocalPaidPreparationResult> {
  const input = {
    ...proposed,
    chat: { ...CanonicalChatRef.assert(proposed.chat) },
    account: {
      accountId: proposed.account.accountId,
      connection: { ...proposed.account.connection },
    },
  };
  OpaqueId.assert(input.actorId);
  OpaqueId.assert(input.sessionId);
  OpaqueId.assert(input.groupId);
  SafeNonnegativeRevision.assert(input.expectedAccessRevision);
  SafeNonnegativeRevision.assert(input.expectedRuleRevision);
  LocalPreparationCursor.assert(input.expectedAfterSequence);
  const origin = new URL(input.origin);
  if (
    origin.origin !== input.origin ||
    origin.username !== "" ||
    origin.password !== "" ||
    (origin.protocol !== "https:" &&
      !(
        origin.protocol === "http:" &&
        (origin.hostname === "localhost" || origin.hostname === "127.0.0.1")
      ))
  )
    throw new Error("Invalid control origin");
  if (
    input.chat.network !== "whatsapp" ||
    input.chat.realmId !== undefined ||
    input.account.connection.network !== "whatsapp" ||
    input.chat.accountId !== input.account.accountId
  )
    throw new Error("Chat unavailable for preparation");
  const controller = new AbortController();
  const abort = (): void => controller.abort();
  signal.addEventListener("abort", abort, { once: true });
  if (signal.aborted) controller.abort();
  const deadline = setTimeout(abort, 30_000);
  const current = (): boolean => !controller.signal.aborted && isCurrent();
  const stopped = new Promise<never>(
    (
      _resolve: r<(value: r<never | PromiseLike<never>>) => void>,
      reject: r<(reason?: unknown) => void>,
    ) => {
      if (controller.signal.aborted) reject(new Error("Preparation cancelled"));
      else
        controller.signal.addEventListener(
          "abort",
          () => reject(new Error("Preparation cancelled")),
          { once: true },
        );
    },
  );
  const operation = (async (): Promise<LocalPaidPreparationResult> => {
    if (!current()) throw new Error("Preparation cancelled");
    const link = await readWhatsAppPreparationLink(input.account);
    if (!current()) throw new Error("Preparation cancelled");
    const installationId = await getInstallationId();
    if (!current()) throw new Error("Preparation cancelled");
    const cookie = await client.getCookie();
    if (!current()) throw new Error("Preparation cancelled");
    const snapshot: CookieClient = {
      getCookie: async (): Promise<string> => cookie,
    };
    const me = await readControlMe(
      snapshot,
      input.origin,
      controller.signal,
      current,
    );
    if (!current()) throw new Error("Preparation cancelled");
    if (me?.id !== input.actorId) throw new Error("Account session changed");
    const device = await registerIngestDevice(
      snapshot,
      input.origin,
      { installationId },
      controller.signal,
      current,
    );
    if (!current()) throw new Error("Preparation cancelled");
    if (device.kind !== "registered")
      throw new Error("Device registration unavailable");
    const source = await registerIngestSourceLink(
      snapshot,
      input.origin,
      input.actorId,
      {
        registrationId: device.registrationId,
        localConnectionId: link.connectionId,
        linkEpoch: link.linkEpoch,
        groupId: input.groupId,
        chat: input.chat,
        expectedAccessRevision: input.expectedAccessRevision,
        expectedRuleRevision: input.expectedRuleRevision,
      },
      controller.signal,
      current,
    );
    if (!current()) throw new Error("Preparation cancelled");
    if (
      source.kind !== "registered" ||
      source.selectionMode !== input.selectionMode ||
      canonicalChatKey(source.chat) !== canonicalChatKey(input.chat)
    )
      throw new Error("Group preparation access changed");
    const result = await preparePaidChatWindow(
      input.account.connection,
      {
        version: 1,
        controlOrigin: input.origin,
        actorId: input.actorId,
        installationId,
        registrationId: device.registrationId,
        sourceLinkId: source.sourceLinkId,
        ownerConnectionId: source.ownerConnectionId,
        connectionId: link.connectionId,
        network: "whatsapp",
        accountId: link.accountId,
        linkEpoch: link.linkEpoch,
        groupId: input.groupId,
        portalId: input.chat.conversationId,
        accessRevision: source.accessRevision,
        ruleRevision: source.ruleRevision,
        selectionMode: source.selectionMode,
        assignmentId: source.assignmentId,
        assignmentEpoch: source.assignmentEpoch,
      },
      input.expectedAfterSequence,
    );
    if (!current()) throw new Error("Preparation cancelled");
    return result;
  })();
  try {
    return await Promise.race([operation, stopped]);
  } finally {
    clearTimeout(deadline);
    signal.removeEventListener("abort", abort);
  }
}
