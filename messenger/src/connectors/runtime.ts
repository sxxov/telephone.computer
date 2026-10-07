import {
  LocalSendCommand,
  LocalSendStatus,
  LocalSendPage,
  LocalSendCursor,
  LocalReplyTarget,
  LocalConnectorChange,
  MAX_LOCAL_REPLY_TARGET_BYTES,
  type LocalSendRecord,
  MAX_LOCAL_SEND_RECORDS,
  MAX_LOCAL_SEND_PAGE_BYTES,
  LocalConnection,
  LocalEventPage,
  LocalRecentEventPage,
  LocalRecentSequence,
  LinkedAccountPage,
  type MetaLoginStatus,
  type MetaLoginSubmission,
  MetaLoginStatus as MetaLoginStatusContract,
  MetaLoginSubmission as MetaLoginSubmissionContract,
  MAX_LOCAL_PAGE_EVENTS,
  MAX_LINKED_ACCOUNT_PAGE,
  WhatsAppLoginStatus,
  WhatsAppPhoneNumber,
  WhatsAppPreparationLink,
  LocalPaidPreparationScope,
  LocalPaidPreparationResult,
  LocalPreparationCursor,
  LocalPaidUploadResult,
  LocalPaidUploadTransport,
  LocalPaidUploadRecord,
  LocalSavedPaidUploadResult,
} from "@telephone/contracts/connector";
import {
  CanonicalChatRef,
  SourceMessageRef,
  canonicalChatKey,
  sourcePartKey,
  OpaqueId,
  type SourceNetwork,
} from "@telephone/contracts/source";
import {
  LocalOwnerContextQuery,
  LocalOwnerContextResult,
  type LocalContextSource,
  assertLocalContextResult,
  sameLocalContextChat,
  MAX_LOCAL_CONTEXT_REQUEST_BYTES,
  MAX_LOCAL_CONTEXT_RESULT_BYTES,
} from "@telephone/contracts/context";
import { HexSha256, MAX_UPLOAD_BATCH_BYTES } from "@telephone/contracts/upload";
import {
  AcceptedPaidChatTerminal,
  LookupIngestTerminal,
} from "@telephone/contracts/observed-work";

import { ConnectorRuntime } from "../../modules/connector-runtime";

export function subscribeConnectorChanges(
  connection: r<LocalConnection>,
  changed: wr<() => void>,
): { remove(): void } {
  const handle = { ...LocalConnection.assert(connection) };
  return ConnectorRuntime.addListener("onLocalChange", (change: r<unknown>) => {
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

export async function listPendingPaidChatTerminals(
  connection: r<LocalConnection>,
  scope: r<{ controlOrigin: string; actorId: string; installationId: string }>,
  afterBatchId: string,
  limit: number,
): Promise<LookupIngestTerminal[]> {
  const handle = { ...LocalConnection.assert(connection) };
  const origin = new URL(scope.controlOrigin);
  const actorId = OpaqueId.assert(scope.actorId);
  const installationId = OpaqueId.assert(scope.installationId);
  if (
    handle.network !== "whatsapp" ||
    origin.origin !== scope.controlOrigin ||
    origin.username !== "" ||
    origin.password !== "" ||
    (origin.protocol !== "https:" &&
      !(
        origin.protocol === "http:" &&
        ["localhost", "127.0.0.1"].includes(origin.hostname)
      )) ||
    (afterBatchId !== "" && !HexSha256.allows(afterBatchId)) ||
    !Number.isInteger(limit) ||
    limit < 1 ||
    limit > 10
  )
    throw new Error("Terminal recovery scope unavailable");
  const raw = await ConnectorRuntime.listPendingPaidChatTerminals(
    handle.connectionId,
    handle.generation,
    origin.origin,
    actorId,
    installationId,
    afterBatchId,
    limit,
  );
  if (new TextEncoder().encode(raw).byteLength > 40 * 1024)
    throw new Error("Terminal listing exceeds bound");
  const items = LookupIngestTerminal.array()
    .atMostLength(10)
    .assert(JSON.parse(raw));
  let previous = afterBatchId;
  for (const item of items) {
    if (
      item.localConnectionId !== handle.connectionId ||
      item.batchId <= previous
    )
      throw new Error("Native terminal listing changed");
    previous = item.batchId;
  }
  return items;
}

export async function recordPaidChatTerminal(
  connection: r<LocalConnection>,
  scope: r<{ controlOrigin: string; actorId: string; installationId: string }>,
  proposed: r<LookupIngestTerminal>,
  accepted: r<AcceptedPaidChatTerminal>,
): Promise<void> {
  const handle = { ...LocalConnection.assert(connection) };
  const input = LookupIngestTerminal.assert(proposed);
  const terminal = AcceptedPaidChatTerminal.assert(accepted);
  const origin = new URL(scope.controlOrigin);
  if (
    handle.network !== "whatsapp" ||
    input.localConnectionId !== handle.connectionId ||
    origin.origin !== scope.controlOrigin ||
    origin.username !== "" ||
    origin.password !== "" ||
    (origin.protocol !== "https:" &&
      !(
        origin.protocol === "http:" &&
        ["localhost", "127.0.0.1"].includes(origin.hostname)
      ))
  )
    throw new Error("Terminal recording scope unavailable");
  await ConnectorRuntime.recordPaidChatTerminal(
    handle.connectionId,
    handle.generation,
    origin.origin,
    OpaqueId.assert(scope.actorId),
    OpaqueId.assert(scope.installationId),
    JSON.stringify(input),
    JSON.stringify(terminal),
  );
}

export async function readLocalConnectorContext(
  connection: r<LocalConnection>,
  accountId: string,
  proposed: r<LocalOwnerContextQuery>,
): Promise<LocalOwnerContextResult> {
  const handle = { ...LocalConnection.assert(connection) };
  const encodedQuery = JSON.stringify(LocalOwnerContextQuery.assert(proposed));
  if (
    new TextEncoder().encode(encodedQuery).byteLength >
    MAX_LOCAL_CONTEXT_REQUEST_BYTES
  )
    throw new Error("Local context request exceeds bound");
  const query = LocalOwnerContextQuery.assert(JSON.parse(encodedQuery));
  if (
    query.connectionId !== handle.connectionId ||
    query.generation !== handle.generation ||
    query.accountId !== accountId ||
    (query.kind === "ids"
      ? query.sources.some(
          (source: r<LocalContextSource>) =>
            !sameLocalContextChat(source.chat, query.chat),
        )
      : (query.kind === "local_neighbors" || query.kind === "local_offset") &&
        !sameLocalContextChat(query.anchor.chat, query.chat))
  )
    throw new Error("Foreign local context request");
  const raw = await ConnectorRuntime.readLocalContext(
    handle.network,
    handle.connectionId,
    handle.generation,
    accountId,
    encodedQuery,
  );
  let result: LocalOwnerContextResult;
  try {
    if (
      raw.length > MAX_LOCAL_CONTEXT_RESULT_BYTES ||
      new TextEncoder().encode(raw).byteLength > MAX_LOCAL_CONTEXT_RESULT_BYTES
    )
      throw new Error("Local context result exceeds bound");
    result = LocalOwnerContextResult.assert(JSON.parse(raw));
  } catch {
    throw new Error("Native local context result invalid");
  }
  return assertLocalContextResult(handle.network, query, result);
}

function samePreparationScope(
  echo: r<LocalPaidPreparationScope>,
  input: r<LocalPaidPreparationScope>,
): boolean {
  return (
    echo.controlOrigin === input.controlOrigin &&
    echo.actorId === input.actorId &&
    echo.installationId === input.installationId &&
    echo.registrationId === input.registrationId &&
    echo.sourceLinkId === input.sourceLinkId &&
    echo.ownerConnectionId === input.ownerConnectionId &&
    echo.connectionId === input.connectionId &&
    echo.network === input.network &&
    echo.accountId === input.accountId &&
    echo.linkEpoch === input.linkEpoch &&
    echo.groupId === input.groupId &&
    echo.portalId === input.portalId &&
    echo.accessRevision === input.accessRevision &&
    echo.ruleRevision === input.ruleRevision &&
    echo.selectionMode === input.selectionMode &&
    echo.assignmentId === input.assignmentId &&
    echo.assignmentEpoch === input.assignmentEpoch
  );
}

export async function readPaidChatUpload(
  connection: r<LocalConnection>,
  prepared: r<Exclude<LocalPaidPreparationResult, { kind: "empty" }>>,
  subsetAfter: string,
  transport: r<LocalPaidUploadTransport>,
): Promise<LocalPaidUploadResult> {
  const { connectionId, generation, network } = connection;
  const scope = { ...LocalPaidPreparationScope.assert(prepared.scope) };
  const window = { ...prepared.window };
  const scopeId = prepared.scopeId;
  const after = LocalPreparationCursor.assert(subsetAfter);
  const encodedTransport = JSON.stringify(
    LocalPaidUploadTransport.assert(transport),
  );
  const encodedScope = JSON.stringify(scope);
  if (
    network !== "whatsapp" ||
    connectionId !== scope.connectionId ||
    prepared.connectionId !== connectionId ||
    prepared.generation !== generation ||
    new TextEncoder().encode(encodedScope).byteLength > 32768 ||
    new TextEncoder().encode(encodedTransport).byteLength > 16384 ||
    BigInt(after) < BigInt(window.afterSequence) ||
    BigInt(after) >= BigInt(window.throughSequence)
  )
    throw new Error("Paid upload scope unavailable");
  const encoded = await ConnectorRuntime.readPaidChatUpload(
    connectionId,
    generation,
    encodedScope,
    window.windowId,
    after,
    encodedTransport,
  );
  let result: LocalPaidUploadResult;
  try {
    if (
      encoded.length > 3 * MAX_UPLOAD_BATCH_BYTES ||
      new TextEncoder().encode(encoded).byteLength > 3 * MAX_UPLOAD_BATCH_BYTES
    )
      throw new Error("Native upload exceeds bound");
    result = LocalPaidUploadResult.assert(JSON.parse(encoded));
  } catch {
    throw new Error("Native upload result invalid");
  }
  if (
    result.connectionId !== connectionId ||
    result.generation !== generation ||
    !samePreparationScope(result.scope, scope) ||
    result.scopeId !== scopeId ||
    result.windowId !== window.windowId ||
    result.windowAfter !== window.afterSequence ||
    result.windowThrough !== window.throughSequence ||
    result.windowIdentityDigest !== window.identityDigest ||
    result.subsetAfter !== after ||
    (result.kind === "ready" &&
      (BigInt(result.subsetThrough) <= BigInt(after) ||
        BigInt(result.subsetThrough) > BigInt(window.throughSequence)))
  )
    throw new Error("Native upload returned a foreign window");
  return result;
}

export async function readSavedPaidChatUpload(
  connection: r<LocalConnection>,
  identity: r<{
    controlOrigin: string;
    actorId: string;
    installationId: string;
  }>,
  lookup: r<LookupIngestTerminal>,
): Promise<LocalSavedPaidUploadResult> {
  const { connectionId, generation, network } =
    LocalConnection.assert(connection);
  const expected = { ...LookupIngestTerminal.assert(lookup) };
  const { controlOrigin, actorId, installationId } = identity;
  if (
    network !== "whatsapp" ||
    expected.localConnectionId !== connectionId ||
    controlOrigin.length > 512 ||
    !controlOrigin ||
    !OpaqueId.allows(actorId) ||
    !OpaqueId.allows(installationId)
  )
    throw new Error("Saved upload identity unavailable");
  const encoded = await ConnectorRuntime.readSavedPaidChatUpload(
    connectionId,
    generation,
    controlOrigin,
    actorId,
    installationId,
    expected.batchId,
  );
  let result: LocalSavedPaidUploadResult;
  try {
    if (
      encoded.length > 3 * MAX_UPLOAD_BATCH_BYTES ||
      new TextEncoder().encode(encoded).byteLength > 3 * MAX_UPLOAD_BATCH_BYTES
    )
      throw new Error("Native saved upload exceeds bound");
    result = LocalSavedPaidUploadResult.assert(JSON.parse(encoded));
  } catch {
    throw new Error("Native saved upload result invalid");
  }
  if (
    result.connectionId !== connectionId ||
    result.generation !== generation ||
    result.batchId !== expected.batchId
  )
    throw new Error("Native saved upload returned a foreign batch");
  if (
    result.kind === "saved_ready" &&
    (result.scope.controlOrigin !== controlOrigin ||
      result.scope.actorId !== actorId ||
      result.scope.installationId !== installationId ||
      result.scope.connectionId !== connectionId ||
      result.originalGeneration !== expected.connectionGeneration ||
      result.scope.registrationId !== expected.registrationId ||
      result.scope.sourceLinkId !== expected.sourceLinkId ||
      result.scope.ownerConnectionId !== expected.ownerConnectionId ||
      result.scope.linkEpoch !== expected.linkEpoch ||
      result.windowId !== expected.windowId ||
      result.windowIdentityDigest !== expected.windowIdentityDigest ||
      result.bodySha256 !== expected.bodySha256 ||
      result.lookup.registrationId !== expected.registrationId ||
      result.lookup.sourceLinkId !== expected.sourceLinkId ||
      result.lookup.ownerConnectionId !== expected.ownerConnectionId ||
      result.lookup.localConnectionId !== expected.localConnectionId ||
      result.lookup.connectionGeneration !== expected.connectionGeneration ||
      result.lookup.linkEpoch !== expected.linkEpoch ||
      result.lookup.batchId !== expected.batchId ||
      result.lookup.windowId !== expected.windowId ||
      result.lookup.windowIdentityDigest !== expected.windowIdentityDigest ||
      result.lookup.bodySha256 !== expected.bodySha256 ||
      BigInt(result.subsetAfter) < BigInt(result.windowAfter) ||
      BigInt(result.subsetThrough) <= BigInt(result.subsetAfter) ||
      BigInt(result.subsetThrough) > BigInt(result.windowThrough) ||
      new TextEncoder().encode(result.bodyJson).byteLength !== result.bodyBytes)
  )
    throw new Error("Native saved upload returned foreign evidence");
  return result;
}

export async function recordPaidChatUploadResult(
  connection: r<LocalConnection>,
  scope: r<LocalPaidPreparationScope>,
  batchId: string,
  bodySha256: string,
  transport: r<LocalPaidUploadTransport>,
  record: r<LocalPaidUploadRecord>,
): Promise<void> {
  if (
    connection.network !== "whatsapp" ||
    connection.connectionId !== scope.connectionId
  )
    throw new Error("Paid upload scope unavailable");
  const encodedScope = JSON.stringify(LocalPaidPreparationScope.assert(scope));
  const encodedTransport = JSON.stringify(
    LocalPaidUploadTransport.assert(transport),
  );
  const encodedRecord = JSON.stringify(LocalPaidUploadRecord.assert(record));
  if (
    new TextEncoder().encode(encodedScope).byteLength > 32768 ||
    new TextEncoder().encode(encodedTransport).byteLength > 16384
  )
    throw new Error("Paid upload metadata exceeds bound");
  await ConnectorRuntime.recordPaidChatUploadResult(
    connection.connectionId,
    connection.generation,
    encodedScope,
    OpaqueId.assert(batchId),
    HexSha256.assert(bodySha256),
    encodedTransport,
    encodedRecord,
  );
}

export interface LinkedLocalAccount {
  connection: LocalConnection;
  accountId: string;
}

export async function readWhatsAppPreparationLink(
  account: r<LinkedLocalAccount>,
): Promise<WhatsAppPreparationLink> {
  const { network, connectionId, generation } = account.connection;
  const accountId = OpaqueId.assert(account.accountId);
  if (network !== "whatsapp")
    throw new Error("WhatsApp preparation requires WhatsApp");
  const link = WhatsAppPreparationLink.assert(
    JSON.parse(
      await ConnectorRuntime.readWhatsAppPreparationLink(
        connectionId,
        generation,
        accountId,
      ),
    ),
  );
  if (
    link.connectionId !== connectionId ||
    link.generation !== generation ||
    link.accountId !== accountId
  )
    throw new Error("Native preparation returned a foreign link");
  return link;
}

export async function preparePaidChatWindow(
  connection: r<LocalConnection>,
  proposed: r<LocalPaidPreparationScope>,
  expectedAfterSequence: string,
): Promise<LocalPaidPreparationResult> {
  const { network, connectionId, generation } = connection;
  const input = { ...LocalPaidPreparationScope.assert(proposed) };
  const expected = LocalPreparationCursor.assert(expectedAfterSequence);
  if (network !== "whatsapp" || input.connectionId !== connectionId)
    throw new Error("Foreign preparation scope");
  const encoded = JSON.stringify(input);
  if (new TextEncoder().encode(encoded).byteLength > 32 * 1024)
    throw new Error("Preparation scope exceeds native bound");
  const result = LocalPaidPreparationResult.assert(
    JSON.parse(
      await ConnectorRuntime.preparePaidChatWindow(
        connectionId,
        generation,
        encoded,
        expected,
      ),
    ),
  );
  const echo = result.scope;
  if (
    result.connectionId !== connectionId ||
    result.generation !== generation ||
    !samePreparationScope(echo, input)
  )
    throw new Error("Native preparation returned a foreign scope");
  if (result.kind === "empty") {
    if (result.cursorSequence !== expected)
      throw new Error("Native empty preparation cursor mismatch");
  } else {
    const window = result.window;
    if (
      window.afterSequence !== expected ||
      window.throughSequence.length < expected.length ||
      (window.throughSequence.length === expected.length &&
        window.throughSequence <= expected) ||
      (result.kind === "prepared" &&
        result.cursorSequence !== window.throughSequence) ||
      result.cursorSequence.length < window.throughSequence.length ||
      (result.cursorSequence.length === window.throughSequence.length &&
        result.cursorSequence < window.throughSequence)
    )
      throw new Error("Native preparation window mismatch");

    const continuation = result.continuation;
    if (continuation.kind !== "complete") {
      const after = BigInt(continuation.subsetAfter);
      if (
        after < BigInt(window.afterSequence) ||
        after >= BigInt(window.throughSequence)
      )
        throw new Error("Native preparation continuation mismatch");
    }
  }
  return result;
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

type MetaInputRequired = Extract<MetaLoginStatus, { status: "input_required" }>;
type MetaLoginField = MetaInputRequired["fields"][number];
type MetaSelectField = Extract<MetaLoginField, { type: "select" }>;

function assertMetaLoginStatus(
  connection: r<LocalConnection>,
  attemptId: r<string>,
  status: r<MetaLoginStatus>,
): MetaLoginStatus {
  if (
    status.connectionId !== connection.connectionId ||
    status.generation !== connection.generation ||
    status.network !== connection.network ||
    status.attemptId !== attemptId
  ) {
    throw new Error("Native connector returned a foreign Meta login status");
  }
  if (status.status === "input_required") {
    return {
      ...status,
      fields: status.fields.map((field: r<MetaLoginField>) =>
        field.type === "select"
          ? {
              ...field,
              options: field.options.map(
                (option: r<MetaSelectField["options"][number]>) => ({
                  ...option,
                }),
              ),
            }
          : { ...field },
      ),
    };
  }
  return { ...status };
}

export async function startMetaLogin(
  connection: r<LocalConnection>,
): Promise<MetaLoginStatus> {
  if (
    connection.network !== "instagram" &&
    connection.network !== "facebook_messenger"
  ) {
    throw new Error("Meta login requires an Instagram or Messenger connector");
  }
  const status = MetaLoginStatusContract.assert(
    JSON.parse(
      await ConnectorRuntime.startMetaLogin(
        connection.network,
        connection.connectionId,
        connection.generation,
      ),
    ),
  );
  assertMetaLoginStatus(connection, status.attemptId, status);
  if (status.status !== "starting") {
    throw new Error("Native connector returned an invalid Meta login start");
  }
  return status;
}

export async function readMetaLoginStep(
  connection: r<LocalConnection>,
  attemptId: r<string>,
): Promise<MetaLoginStatus> {
  if (
    connection.network !== "instagram" &&
    connection.network !== "facebook_messenger"
  ) {
    throw new Error("Meta login requires an Instagram or Messenger connector");
  }
  const verifiedAttempt = OpaqueId.assert(attemptId);
  const status = MetaLoginStatusContract.assert(
    JSON.parse(
      await ConnectorRuntime.readMetaLoginStep(
        connection.network,
        connection.connectionId,
        connection.generation,
        verifiedAttempt,
      ),
    ),
  );
  return assertMetaLoginStatus(connection, verifiedAttempt, status);
}

export async function submitMetaLoginStep(
  connection: r<LocalConnection>,
  submission: r<MetaLoginSubmission>,
): Promise<void> {
  if (
    connection.network !== "instagram" &&
    connection.network !== "facebook_messenger"
  ) {
    throw new Error("Meta login requires an Instagram or Messenger connector");
  }
  const verifiedSubmission = MetaLoginSubmissionContract.assert(submission);
  if (
    verifiedSubmission.connectionId !== connection.connectionId ||
    verifiedSubmission.generation !== connection.generation ||
    verifiedSubmission.network !== connection.network
  ) {
    throw new Error("Meta login submission belongs to a different connector");
  }
  const status = await readMetaLoginStep(
    connection,
    verifiedSubmission.attemptId,
  );
  if (
    status.status !== "input_required" ||
    status.stepToken !== verifiedSubmission.stepToken ||
    status.fields.length !== verifiedSubmission.fields.length
  ) {
    throw new Error("Meta login submission does not match the current step");
  }
  const seen = new Set<string>();
  for (const field of verifiedSubmission.fields) {
    if (seen.has(field.id)) {
      throw new Error("Meta login submission contains a duplicate field");
    }
    seen.add(field.id);
    const currentField = status.fields.find(
      (candidate: r<MetaLoginField>) => candidate.id === field.id,
    );
    if (
      currentField === undefined ||
      (currentField.type === "select" &&
        !currentField.options.some(
          (option: r<MetaSelectField["options"][number]>) =>
            option.id === field.value,
        ))
    ) {
      throw new Error(
        "Meta login submission contains a non-current field value",
      );
    }
  }
  for (const currentField of status.fields) {
    if (!seen.has(currentField.id)) {
      throw new Error("Meta login submission omits a current field");
    }
  }
  await ConnectorRuntime.submitMetaLoginStep(
    connection.network,
    JSON.stringify(verifiedSubmission),
  );
}

export async function cancelMetaLogin(
  connection: r<LocalConnection>,
  attemptId: r<string>,
): Promise<MetaLoginStatus> {
  if (
    connection.network !== "instagram" &&
    connection.network !== "facebook_messenger"
  ) {
    throw new Error("Meta login requires an Instagram or Messenger connector");
  }
  const verifiedAttempt = OpaqueId.assert(attemptId);
  const status = MetaLoginStatusContract.assert(
    JSON.parse(
      await ConnectorRuntime.cancelMetaLogin(
        connection.network,
        connection.connectionId,
        connection.generation,
        verifiedAttempt,
      ),
    ),
  );
  assertMetaLoginStatus(connection, verifiedAttempt, status);
  if (
    status.status !== "cancelling" &&
    status.status !== "cancelled" &&
    status.status !== "linked" &&
    status.status !== "failed"
  ) {
    throw new Error(
      "Native connector returned an invalid Meta login cancel result",
    );
  }
  return status;
}

function verifySendRecord(
  record: r<LocalSendRecord>,
  connection: r<LocalConnection>,
  chat: r<CanonicalChatRef>,
): void {
  const display = record.display;
  if (display.kind === "canonical") {
    if (
      display.event.connectionId !== connection.connectionId ||
      display.event.generation !== connection.generation ||
      canonicalChatKey(display.event.source.chat) !== canonicalChatKey(chat)
    )
      throw new Error("Foreign canonical send observation");
  } else if (display.kind === "removed") {
    if (canonicalChatKey(display.source.chat) !== canonicalChatKey(chat))
      throw new Error("Foreign send removal");
  } else if (
    display.replyTo !== undefined &&
    canonicalChatKey(display.replyTo.chat) !== canonicalChatKey(chat)
  )
    throw new Error("Foreign provisional reply");
}

export async function sendConnectorMessage(
  connection: r<LocalConnection>,
  command: r<LocalSendCommand>,
): Promise<LocalSendStatus> {
  const handle = { ...LocalConnection.assert(connection) };
  const encoded = JSON.stringify(LocalSendCommand.assert(command));
  const saved = LocalSendCommand.assert(JSON.parse(encoded));
  if (
    handle.network !== "whatsapp" ||
    saved.chat.network !== handle.network ||
    saved.connectionId !== handle.connectionId ||
    saved.generation !== handle.generation ||
    (saved.replyTo !== undefined &&
      canonicalChatKey(saved.replyTo.chat) !== canonicalChatKey(saved.chat))
  )
    throw new Error("Invalid connector send scope");
  const raw = await ConnectorRuntime.sendLocalMessage(
    handle.connectionId,
    handle.generation,
    encoded,
  );
  if (new TextEncoder().encode(raw).byteLength > MAX_LOCAL_SEND_PAGE_BYTES)
    throw new Error("Send response exceeds bound");
  const result = LocalSendStatus.assert(JSON.parse(raw));
  if (
    result.connectionId !== handle.connectionId ||
    result.generation !== handle.generation ||
    canonicalChatKey(result.chat) !== canonicalChatKey(saved.chat) ||
    result.kind !== "saved" ||
    result.record.commandId !== saved.commandId
  )
    throw new Error("Send result identity mismatch");
  verifySendRecord(result.record, handle, saved.chat);
  return result;
}

export async function readConnectorSendStatus(
  connection: r<LocalConnection>,
  chat: r<CanonicalChatRef>,
  commandId: string,
): Promise<LocalSendStatus> {
  const handle = { ...LocalConnection.assert(connection) };
  const encodedChat = JSON.stringify(CanonicalChatRef.assert(chat));
  const selected = CanonicalChatRef.assert(JSON.parse(encodedChat));
  const id = OpaqueId.assert(commandId);
  if (handle.network !== "whatsapp" || selected.network !== handle.network)
    throw new Error("Invalid send recovery scope");
  const raw = await ConnectorRuntime.readLocalSendStatus(
    handle.connectionId,
    handle.generation,
    encodedChat,
    id,
  );
  if (new TextEncoder().encode(raw).byteLength > MAX_LOCAL_SEND_PAGE_BYTES)
    throw new Error("Send response exceeds bound");
  const result = LocalSendStatus.assert(JSON.parse(raw));
  if (
    result.connectionId !== handle.connectionId ||
    result.generation !== handle.generation ||
    canonicalChatKey(result.chat) !== canonicalChatKey(selected) ||
    (result.kind === "saved" ? result.record.commandId : result.commandId) !==
      id
  )
    throw new Error("Send recovery identity mismatch");
  if (result.kind === "saved")
    verifySendRecord(result.record, handle, selected);
  return result;
}

export async function readConnectorSendStatuses(
  connection: r<LocalConnection>,
  chat: r<CanonicalChatRef>,
  cursor: r<LocalSendCursor> | null,
  limit: number,
): Promise<LocalSendPage> {
  const handle = { ...LocalConnection.assert(connection) };
  const encodedChat = JSON.stringify(CanonicalChatRef.assert(chat));
  const selected = CanonicalChatRef.assert(JSON.parse(encodedChat));
  const encodedCursor = JSON.stringify(
    LocalSendCursor.or("null").assert(cursor),
  );
  const before = LocalSendCursor.or("null").assert(JSON.parse(encodedCursor));
  if (
    handle.network !== "whatsapp" ||
    selected.network !== handle.network ||
    !Number.isInteger(limit) ||
    limit < 1 ||
    limit > MAX_LOCAL_SEND_RECORDS ||
    (before !== null &&
      (before.connectionId !== handle.connectionId ||
        before.generation !== handle.generation ||
        canonicalChatKey(before.chat) !== canonicalChatKey(selected)))
  )
    throw new Error("Invalid send page scope");
  const raw = await ConnectorRuntime.readLocalSendStatuses(
    handle.connectionId,
    handle.generation,
    encodedChat,
    encodedCursor,
    limit,
  );
  if (new TextEncoder().encode(raw).byteLength > MAX_LOCAL_SEND_PAGE_BYTES)
    throw new Error("Send page exceeds bound");
  const page = LocalSendPage.assert(JSON.parse(raw));
  if (
    page.connectionId !== handle.connectionId ||
    page.generation !== handle.generation ||
    canonicalChatKey(page.chat) !== canonicalChatKey(selected) ||
    page.items.length > limit
  )
    throw new Error("Send page identity mismatch");
  let previous = before?.beforeSequence ?? null;
  for (const item of page.items) {
    if (previous !== null && BigInt(item.sequence) >= BigInt(previous))
      throw new Error("Send page ordinal order mismatch");
    verifySendRecord(item, handle, selected);
    previous = item.sequence;
  }
  if (
    page.nextCursor !== null &&
    (page.nextCursor.connectionId !== handle.connectionId ||
      page.nextCursor.generation !== handle.generation ||
      canonicalChatKey(page.nextCursor.chat) !== canonicalChatKey(selected) ||
      page.nextCursor.beforeSequence !== previous)
  )
    throw new Error("Send page cursor mismatch");
  return page;
}

export async function readConnectorReplyTarget(
  connection: r<LocalConnection>,
  source: r<SourceMessageRef>,
): Promise<LocalReplyTarget> {
  const handle = { ...LocalConnection.assert(connection) };
  const encoded = JSON.stringify(SourceMessageRef.assert(source));
  const selected = SourceMessageRef.assert(JSON.parse(encoded));
  if (handle.network !== "whatsapp" || selected.chat.network !== handle.network)
    throw new Error("Invalid reply lookup scope");
  const raw = await ConnectorRuntime.readLocalReplyTarget(
    handle.connectionId,
    handle.generation,
    encoded,
  );
  if (new TextEncoder().encode(raw).byteLength > MAX_LOCAL_REPLY_TARGET_BYTES)
    throw new Error("Reply lookup exceeds bound");
  const result = LocalReplyTarget.assert(JSON.parse(raw));
  if (
    result.connectionId !== handle.connectionId ||
    result.generation !== handle.generation ||
    canonicalChatKey(result.chat) !== canonicalChatKey(selected.chat) ||
    sourcePartKey(result.source) !== sourcePartKey(selected) ||
    result.source.revisionId !== selected.revisionId
  )
    throw new Error("Reply lookup identity mismatch");
  if (result.kind === "observed") {
    const event = result.event;
    if (
      event.connectionId !== handle.connectionId ||
      event.generation !== handle.generation ||
      canonicalChatKey(event.source.chat) !== canonicalChatKey(selected.chat) ||
      event.source.messageId !== selected.messageId ||
      (selected.partId !== undefined &&
        selected.partId !== event.source.partId) ||
      (selected.revisionId !== undefined &&
        selected.revisionId !== event.source.revisionId &&
        !(selected.revisionId === "0" && event.source.revisionId === undefined))
    )
      throw new Error("Reply observation identity mismatch");
  }
  return result;
}
