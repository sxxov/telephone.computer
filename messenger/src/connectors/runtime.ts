import {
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
} from "@telephone/contracts/connector";
import {
  OpaqueId,
  sourcePartKey,
  type SourceNetwork,
} from "@telephone/contracts/source";
import {
  LocalOwnerContextQuery,
  LocalOwnerContextResult,
  type LocalContextChat,
  type LocalContextSource,
  type LocalContextFound,
  type LocalContextDeleted,
  type LocalContextIdItem,
  MAX_LOCAL_CONTEXT_REQUEST_BYTES,
  MAX_LOCAL_CONTEXT_RESULT_BYTES,
} from "@telephone/contracts/context";
import { HexSha256, MAX_UPLOAD_BATCH_BYTES } from "@telephone/contracts/upload";

import { ConnectorRuntime } from "../../modules/connector-runtime";

function sameContextChat(
  left: r<LocalContextChat>,
  right: r<LocalContextChat>,
): boolean {
  return (
    left.network === right.network &&
    left.accountId === right.accountId &&
    left.conversationId === right.conversationId
  );
}

function sameContextSource(
  left: r<LocalContextSource>,
  right: r<LocalContextSource>,
): boolean {
  return (
    sourcePartKey(left) === sourcePartKey(right) &&
    left.revisionId === right.revisionId
  );
}

function validContextRow(
  row: r<LocalContextFound | LocalContextDeleted>,
  chat: r<LocalContextChat>,
  through: string,
): boolean {
  return (
    sameContextChat(row.source.chat, chat) &&
    BigInt(row.sequence) <= BigInt(through) &&
    (row.status !== "found" ||
      row.replyTo === null ||
      sameContextChat(row.replyTo.chat, chat))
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
            !sameContextChat(source.chat, query.chat),
        )
      : !sameContextChat(query.anchor.chat, query.chat))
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
  if (
    result.connectionId !== handle.connectionId ||
    result.generation !== handle.generation ||
    result.accountId !== accountId ||
    !sameContextChat(result.chat, query.chat) ||
    result.requestedThroughSequence !== query.throughSequence ||
    result.kind !== query.kind ||
    (result.kind === "local_neighbors" &&
      (query.kind !== "local_neighbors" ||
        !sameContextSource(result.anchor, query.anchor) ||
        result.direction !== query.direction))
  )
    throw new Error("Native local context echo mismatch");
  const matchesScope =
    query.chat.network === handle.network && query.chat.accountId === accountId;
  if (
    (result.status === "scope_mismatch") === matchesScope ||
    (result.status === "changed" && query.throughSequence === null)
  )
    throw new Error("Native local context scope mismatch");
  if (result.status !== "ok") return result;
  if (
    query.chat.network !== handle.network ||
    query.chat.accountId !== accountId ||
    (query.throughSequence !== null &&
      query.throughSequence !== result.throughSequence)
  )
    throw new Error("Native local context scope mismatch");
  if (result.kind === "ids" && query.kind === "ids") {
    if (
      result.items.length !== query.sources.length ||
      result.items.some((item: r<LocalContextIdItem>, index: number) => {
        const requested = query.sources[index];
        if (!requested || !sameContextSource(item.requested, requested))
          return true;
        if (
          (requested.partId === undefined || requested.revisionId === "0") &&
          item.status !== "unavailable"
        )
          return true;
        if (item.status !== "found" && item.status !== "deleted") return false;
        if (!validContextRow(item.row, query.chat, result.throughSequence))
          return true;
        return item.row.rowKind === "event"
          ? !sameContextSource(item.row.source, requested)
          : item.row.source.messageId !== requested.messageId;
      })
    )
      throw new Error("Native local context ID mismatch");
  } else if (
    result.kind === "local_neighbors" &&
    query.kind === "local_neighbors"
  ) {
    if (
      query.anchor.partId === undefined ||
      query.anchor.revisionId === "0" ||
      (query.cursorSequence !== null &&
        BigInt(query.cursorSequence) > BigInt(result.throughSequence))
    )
      throw new Error("Native local context anchor mismatch");
    let previous = query.cursorSequence;
    for (const row of result.rows) {
      if (
        !validContextRow(row, query.chat, result.throughSequence) ||
        sameContextSource(row.source, query.anchor) ||
        (previous !== null &&
          (query.direction === "before"
            ? BigInt(row.sequence) >= BigInt(previous)
            : BigInt(row.sequence) <= BigInt(previous)))
      )
        throw new Error("Native local context row mismatch");
      previous = row.sequence;
    }
    if (
      result.rows.length > query.limit ||
      (result.nextCursorSequence !== null &&
        (result.rows.length === 0 || result.nextCursorSequence !== previous))
    )
      throw new Error("Native local context cursor mismatch");
  }
  return result;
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
