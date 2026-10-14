import {
  LocalConnectorChange,
  LocalConnection,
  LocalEventPage,
  LocalRecentEventPage,
  LocalRecentSequence,
  LinkedAccountPage,
  MAX_LOCAL_PAGE_EVENTS,
  MAX_LINKED_ACCOUNT_PAGE,
  WhatsAppLoginStatus,
  WhatsAppPhoneNumber,
} from "@common/contracts/connector";
import { OpaqueId, type SourceNetwork } from "@common/contracts/source";

import { ConnectorRuntime } from "../../modules/connector-runtime";

export function subscribeConnectorChanges(
  connection: r<LocalConnection>,
  changed: r<() => void>,
): { remove(): void } {
  const handle = { ...LocalConnection.assert(connection) };
  return ConnectorRuntime.addListener("onLocalChange", (change) => {
    try {
      const event = LocalConnectorChange.assert(change);
      if (
        event.network === handle.network &&
        event.connectionId === handle.connectionId &&
        event.generation === handle.generation
      )
        changed();
    } catch {
      /* Invalid native hints never authorize a read. */
    }
  });
}

export interface LinkedLocalAccount {
  connection: LocalConnection;
  accountId: string;
}

export async function openConnector(
  network: r<SourceNetwork>,
): Promise<LocalConnection> {
  const identity = LocalConnection.assert(
    JSON.parse(await ConnectorRuntime.open(network)),
  );
  if (identity.network !== network) {
    throw new Error("Native connector opened a different source network");
  }
  return identity;
}

export async function closeConnector(network: r<SourceNetwork>): Promise<void> {
  await ConnectorRuntime.close(network);
}

export async function readConnectorEvents(
  connection: r<LocalConnection>,
  accountId: r<string>,
  after: r<string>,
  limit: r<number>,
): Promise<LocalEventPage> {
  const verifiedAccount = OpaqueId.assert(accountId);
  if (after !== "0" && !LocalRecentSequence.allows(after)) {
    throw new Error("Invalid local connector cursor");
  }
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_LOCAL_PAGE_EVENTS) {
    throw new Error("Invalid local connector page limit");
  }
  const page = LocalEventPage.assert(
    JSON.parse(
      await ConnectorRuntime.readEvents(
        connection.network,
        connection.connectionId,
        connection.generation,
        verifiedAccount,
        after,
        limit,
      ),
    ),
  );
  if (
    page.connectionId !== connection.connectionId ||
    page.generation !== connection.generation ||
    page.events.length > limit ||
    page.next !== page.events.at(-1)?.sequence
  ) {
    throw new Error("Local connector returned a foreign event page");
  }
  let previous = after;
  for (const item of page.events) {
    const sequence = LocalRecentSequence.assert(item.sequence);
    let foreignScope = false;
    switch (item.kind) {
      case "message":
      case "message_changed":
        foreignScope =
          item.source.chat.network !== connection.network ||
          item.source.chat.accountId !== verifiedAccount;
        break;
      case "history_coverage":
        foreignScope =
          item.chat.network !== connection.network ||
          item.chat.accountId !== verifiedAccount;
        break;
      case "login_progress":
      case "connection_status":
        foreignScope = item.network !== connection.network;
        break;
      case "command_status":
        break;
    }
    if (
      sequence.length < previous.length ||
      (sequence.length === previous.length && sequence <= previous) ||
      item.connectionId !== connection.connectionId ||
      item.generation !== connection.generation ||
      foreignScope
    ) {
      throw new Error("Native connector returned an invalid local event");
    }
    previous = sequence;
  }
  return page;
}

export async function readRecentConnectorEvents(
  connection: r<LocalConnection>,
  accountId: r<string>,
  before: string | null,
  limit: number,
): Promise<LocalRecentEventPage> {
  const verifiedAccount = OpaqueId.assert(accountId);
  const verifiedBefore =
    before === null ? "" : LocalRecentSequence.assert(before);
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_LOCAL_PAGE_EVENTS) {
    throw new Error("Invalid recent local connector page limit");
  }
  const page = LocalRecentEventPage.assert(
    JSON.parse(
      await ConnectorRuntime.readRecentEvents(
        connection.network,
        connection.connectionId,
        connection.generation,
        verifiedAccount,
        verifiedBefore,
        limit,
      ),
    ),
  );
  if (
    page.connectionId !== connection.connectionId ||
    page.generation !== connection.generation ||
    page.accountId !== verifiedAccount ||
    page.events.length > limit ||
    (page.nextOlderThan !== undefined &&
      page.nextOlderThan !== page.events.at(-1)?.sequence)
  ) {
    throw new Error("Native connector returned a foreign recent event page");
  }
  let previous: string | null = before;
  for (const item of page.events) {
    const sequence = LocalRecentSequence.assert(item.sequence);
    if (
      (previous !== null &&
        (sequence.length > previous.length ||
          (sequence.length === previous.length && sequence >= previous))) ||
      (item.kind !== "message" && item.kind !== "message_changed") ||
      item.connectionId !== connection.connectionId ||
      item.generation !== connection.generation ||
      item.source.chat.network !== connection.network ||
      item.source.chat.accountId !== verifiedAccount
    ) {
      throw new Error("Native connector returned an invalid recent event");
    }
    previous = sequence;
  }
  return page;
}

export async function listLinkedAccounts(
  connection: r<LocalConnection>,
  afterAccountId: string | null,
  limit: number,
): Promise<LinkedAccountPage> {
  if (
    !Number.isInteger(limit) ||
    limit < 1 ||
    limit > MAX_LINKED_ACCOUNT_PAGE
  ) {
    throw new Error("Invalid linked account page limit");
  }
  const after = afterAccountId === null ? "" : OpaqueId.assert(afterAccountId);
  const page = LinkedAccountPage.assert(
    JSON.parse(
      await ConnectorRuntime.listLinkedAccounts(
        connection.network,
        connection.connectionId,
        connection.generation,
        after,
        limit,
      ),
    ),
  );
  if (
    page.network !== connection.network ||
    page.connectionId !== connection.connectionId ||
    page.generation !== connection.generation
  ) {
    throw new Error("Native connector returned a foreign account page");
  }
  return page;
}

export async function startWhatsAppPhoneLogin(
  connection: r<LocalConnection>,
): Promise<WhatsAppLoginStatus> {
  if (connection.network !== "whatsapp") {
    throw new Error("WhatsApp login requires a WhatsApp connector");
  }
  const status = WhatsAppLoginStatus.assert(
    JSON.parse(
      await ConnectorRuntime.startWhatsAppPhoneLogin(
        connection.connectionId,
        connection.generation,
      ),
    ),
  );
  if (status.status !== "starting") {
    throw new Error("Native connector returned an invalid login start");
  }
  return status;
}

export async function nextWhatsAppPhoneLoginStep(
  connection: r<LocalConnection>,
  attemptId: r<string>,
): Promise<WhatsAppLoginStatus> {
  if (connection.network !== "whatsapp") {
    throw new Error("WhatsApp login requires a WhatsApp connector");
  }
  const verifiedAttempt = OpaqueId.assert(attemptId);
  const status = WhatsAppLoginStatus.assert(
    JSON.parse(
      await ConnectorRuntime.nextWhatsAppPhoneLoginStep(
        connection.connectionId,
        connection.generation,
        verifiedAttempt,
      ),
    ),
  );
  if (status.attemptId !== verifiedAttempt || status.status === "starting") {
    throw new Error("Native connector returned a foreign login step");
  }
  return status;
}

export async function submitWhatsAppPhoneNumber(
  connection: r<LocalConnection>,
  attemptId: r<string>,
  phoneNumber: r<string>,
): Promise<void> {
  if (connection.network !== "whatsapp") {
    throw new Error("WhatsApp login requires a WhatsApp connector");
  }
  await ConnectorRuntime.submitWhatsAppPhoneNumber(
    connection.connectionId,
    connection.generation,
    OpaqueId.assert(attemptId),
    WhatsAppPhoneNumber.assert(phoneNumber),
  );
}

export async function cancelWhatsAppPhoneLogin(
  connection: r<LocalConnection>,
  attemptId: r<string>,
): Promise<void> {
  if (connection.network !== "whatsapp") {
    throw new Error("WhatsApp login requires a WhatsApp connector");
  }
  await ConnectorRuntime.cancelWhatsAppPhoneLogin(
    connection.connectionId,
    connection.generation,
    OpaqueId.assert(attemptId),
  );
}
