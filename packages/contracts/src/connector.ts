import { type } from "arktype";

import {
  CanonicalChatRef,
  LocalSourceInstanceId,
  OpaqueId,
  SafeNonnegativeRevision,
  SourceMessageRef,
  SourceNetwork,
} from "./source.js";
import { HexSha256, MAX_UPLOAD_BATCH_BYTES } from "./upload.js";

export const MAX_LOCAL_PAGE_EVENTS = 100;
export const MAX_LOCAL_TEXT_LENGTH = 32_000;

const LocalSequence = type("string").matching(/^[1-9][0-9]{0,19}$/);
export const LocalRecentSequence = type("string")
  .matching(/^[1-9][0-9]{0,18}$/)
  .narrow(
    (value: r<string>) => value.length < 19 || value <= "9223372036854775807",
  );
const PreparationSequence = LocalRecentSequence.narrow(
  (value: r<string>) => value.trim() === value,
);
export const LocalPreparationCursor = PreparationSequence.or("'0'");

export const WhatsAppPreparationLink = type({
  "+": "reject",
  version: "1",
  network: "'whatsapp'",
  connectionId: LocalSourceInstanceId,
  generation: LocalSourceInstanceId,
  accountId: OpaqueId,
  linkEpoch: LocalSourceInstanceId,
});

export type WhatsAppPreparationLink = typeof WhatsAppPreparationLink.infer;

export const LocalPaidPreparationScope = type({
  "+": "reject",
  version: "1",
  controlOrigin: type("string > 0").atMostLength(512),
  actorId: OpaqueId,
  installationId: OpaqueId,
  registrationId: OpaqueId,
  sourceLinkId: OpaqueId,
  ownerConnectionId: OpaqueId,
  connectionId: LocalSourceInstanceId,
  network: "'whatsapp'",
  accountId: OpaqueId,
  linkEpoch: LocalSourceInstanceId,
  groupId: OpaqueId,
  portalId: OpaqueId,
  accessRevision: SafeNonnegativeRevision,
  ruleRevision: SafeNonnegativeRevision,
  selectionMode: "'all' | 'explicit'",
  assignmentId: OpaqueId,
  assignmentEpoch: SafeNonnegativeRevision,
});

export type LocalPaidPreparationScope = typeof LocalPaidPreparationScope.infer;

const PreparationWindow = type({
  "+": "reject",
  windowId: PreparationSequence,
  afterSequence: LocalPreparationCursor,
  throughSequence: PreparationSequence,
  count: type("number.integer > 0").atMost(100),
  identityDigest: type("string")
    .atMostLength(64)
    .matching(/^[0-9a-f]{64}$/),
  selected: type("number.integer >= 0").atMost(100),
  deferred: type("number.integer >= 0").atMost(100),
}).narrow(
  (window: r<{ count: number; selected: number; deferred: number }>) =>
    window.selected + window.deferred === window.count,
);

const PreparationResultEnvelope = {
  version: "1",
  connectionId: LocalSourceInstanceId,
  generation: LocalSourceInstanceId,
  scope: LocalPaidPreparationScope,
  scopeId: PreparationSequence,
  cursorSequence: LocalPreparationCursor,
} as const;

const PreparationContinuation = type({
  "+": "reject",
  kind: "'ready'",
  subsetAfter: LocalPreparationCursor,
  unresolvedReceipts: "boolean",
})
  .or({
    "+": "reject",
    kind: "'blocked'",
    subsetAfter: LocalPreparationCursor,
    reason: "'pending_receipt'",
    unresolvedReceipts: "true",
  })
  .or({
    "+": "reject",
    kind: "'blocked'",
    subsetAfter: LocalPreparationCursor,
    reason: "'source_changed'",
    unresolvedReceipts: "boolean",
  })
  .or({
    "+": "reject",
    kind: "'complete'",
    unresolvedReceipts: "boolean",
  });

export const LocalPaidPreparationResult = type({
  "+": "reject",
  ...PreparationResultEnvelope,
  kind: "'prepared' | 'replayed'",
  window: PreparationWindow,
  continuation: PreparationContinuation,
}).or({
  "+": "reject",
  ...PreparationResultEnvelope,
  kind: "'empty'",
});

export type LocalPaidPreparationResult =
  typeof LocalPaidPreparationResult.infer;

export const LocalPaidUploadTransport = type({
  "+": "reject",
  version: "1",
  sessionId: OpaqueId,
  reservationId: OpaqueId,
  grantId: OpaqueId,
  socketId: OpaqueId,
  leaseId: OpaqueId,
  leaseGeneration: SafeNonnegativeRevision,
  workerFence: SafeNonnegativeRevision,
});
export type LocalPaidUploadTransport = typeof LocalPaidUploadTransport.infer;

const LocalPaidChatTerminalLookupShape = type({
  "+": "reject",
  registrationId: OpaqueId,
  sourceLinkId: OpaqueId,
  ownerConnectionId: OpaqueId,
  localConnectionId: LocalSourceInstanceId,
  connectionGeneration: LocalSourceInstanceId,
  linkEpoch: LocalSourceInstanceId,
  batchId: OpaqueId,
  windowId: LocalRecentSequence,
  windowIdentityDigest: HexSha256,
  bodySha256: HexSha256,
});
export const LocalPaidChatTerminalLookup =
  LocalPaidChatTerminalLookupShape.narrow(
    (input: r<typeof LocalPaidChatTerminalLookupShape.infer>) =>
      new TextEncoder().encode(JSON.stringify(input)).byteLength <= 4096,
  );
export type LocalPaidChatTerminalLookup =
  typeof LocalPaidChatTerminalLookup.infer;

const PaidUploadEnvelope = {
  version: "1",
  connectionId: LocalSourceInstanceId,
  generation: LocalSourceInstanceId,
  scope: LocalPaidPreparationScope,
  scopeId: PreparationSequence,
  windowId: PreparationSequence,
  windowAfter: LocalPreparationCursor,
  windowThrough: PreparationSequence,
  windowIdentityDigest: HexSha256,
  subsetAfter: LocalPreparationCursor,
} as const;
const PaidUploadCounts = {
  pending: type("number.integer >= 0").atMost(100),
  deferred: type("number.integer >= 0").atMost(100),
} as const;

export const LocalPaidUploadReady = type({
  "+": "reject",
  ...PaidUploadEnvelope,
  ...PaidUploadCounts,
  kind: "'ready'",
  subsetThrough: PreparationSequence,
  encoderVersion: "1",
  batchId: OpaqueId,
  bodyJson: type("string > 0").atMostLength(MAX_UPLOAD_BATCH_BYTES),
  bodySha256: HexSha256,
  bodyBytes: type("number.integer > 0").atMost(MAX_UPLOAD_BATCH_BYTES),
  observationCount: type("number.integer > 0").atMost(100),
});
export type LocalPaidUploadReady = typeof LocalPaidUploadReady.infer;

export const LocalSavedPaidUploadTransport = type({
  "+": "reject",
  sessionId: OpaqueId,
  reservationId: OpaqueId,
  workerFence: SafeNonnegativeRevision.atLeast(1),
  leaseId: OpaqueId,
  leaseGeneration: SafeNonnegativeRevision,
});
export type LocalSavedPaidUploadTransport =
  typeof LocalSavedPaidUploadTransport.infer;

export const LocalSavedPaidUploadReady = type({
  "+": "reject",
  ...PaidUploadEnvelope,
  kind: "'saved_ready'",
  originalGeneration: LocalSourceInstanceId,
  originalTransport: LocalSavedPaidUploadTransport,
  subsetThrough: PreparationSequence,
  encoderVersion: "1",
  batchId: HexSha256,
  bodyJson: type("string > 0").atMostLength(MAX_UPLOAD_BATCH_BYTES),
  bodySha256: HexSha256,
  bodyBytes: type("number.integer > 0").atMost(MAX_UPLOAD_BATCH_BYTES),
  observationCount: type("number.integer > 0").atMost(100),
  lookup: LocalPaidChatTerminalLookup,
  lookupDigest: HexSha256,
  bindingDigest: HexSha256,
  memberDigest: HexSha256,
});
export type LocalSavedPaidUploadReady = typeof LocalSavedPaidUploadReady.infer;
export const LocalSavedPaidUploadResult = LocalSavedPaidUploadReady.or({
  "+": "reject",
  version: "1",
  kind: "'saved_blocked'",
  connectionId: LocalSourceInstanceId,
  generation: LocalSourceInstanceId,
  batchId: HexSha256,
  reason: "'source_changed' | 'source_unavailable' | 'batch_conflict'",
});
export type LocalSavedPaidUploadResult =
  typeof LocalSavedPaidUploadResult.infer;

export const LocalPaidUploadResult = LocalPaidUploadReady.or({
  "+": "reject",
  ...PaidUploadEnvelope,
  ...PaidUploadCounts,
  kind: "'empty'",
})
  .or({
    "+": "reject",
    ...PaidUploadEnvelope,
    ...PaidUploadCounts,
    kind: "'unreplayable'",
    batchId: OpaqueId,
    bodySha256: HexSha256,
    reason: "'source_changed' | 'source_unavailable'",
  })
  .or({
    "+": "reject",
    ...PaidUploadEnvelope,
    kind: "'attempts_exhausted'",
  })
  .or({
    "+": "reject",
    ...PaidUploadEnvelope,
    kind: "'saved_upload_unresolved'",
    reason: "'pending_receipt' | 'source_changed'",
  });
export type LocalPaidUploadResult = typeof LocalPaidUploadResult.infer;

export const LocalPaidUploadRecord = type({
  "+": "reject",
  kind: "'received' | 'unreplayable'",
});
export type LocalPaidUploadRecord = typeof LocalPaidUploadRecord.infer;
const LocalText = type("string").atMostLength(MAX_LOCAL_TEXT_LENGTH);

export const LocalConnection = type({
  "+": "reject",
  version: "1",
  network: SourceNetwork,
  connectionId: OpaqueId,
  generation: OpaqueId,
});

export type LocalConnection = typeof LocalConnection.infer;

export const LocalConnectorChange = LocalConnection;
export type LocalConnectorChange = typeof LocalConnectorChange.infer;

export const MAX_LINKED_ACCOUNT_PAGE = 100;
export const MAX_HISTORY_REQUEST_MESSAGES = 100;

const NonnegativeCount = type("number.integer >= 0").atMost(
  Number.MAX_SAFE_INTEGER,
);

const OriginalMessageTime = type("string.date.iso").matching(
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{0,8}[1-9])?Z$/,
);

export const LinkedAccountPage = type({
  "+": "reject",
  version: "1",
  network: SourceNetwork,
  connectionId: OpaqueId,
  generation: OpaqueId,
  accounts: type({ "+": "reject", accountId: OpaqueId })
    .array()
    .atMostLength(MAX_LINKED_ACCOUNT_PAGE),
  "nextAfterAccountId?": OpaqueId,
});

export type LinkedAccountPage = typeof LinkedAccountPage.infer;

export const LocalConnectorEvent = type({
  "+": "reject",
  version: "1",
  kind: "'login_progress'",
  sequence: LocalSequence,
  connectionId: OpaqueId,
  generation: OpaqueId,
  network: SourceNetwork,
  stage: "'waiting' | 'linked' | 'failed'",
})
  .or({
    "+": "reject",
    version: "1",
    kind: "'connection_status'",
    sequence: LocalSequence,
    connectionId: OpaqueId,
    generation: OpaqueId,
    network: SourceNetwork,
    status: "'connected' | 'reconnecting' | 'disconnected' | 'failed'",
  })
  .or(
    type({
      "+": "reject",
      version: "1",
      kind: "'message'",
      sequence: LocalSequence,
      eventId: OpaqueId,
      connectionId: OpaqueId,
      generation: OpaqueId,
      source: SourceMessageRef,
      senderId: OpaqueId,
      sourceTimestamp: "string.date.iso",
      "observedAt?": "string.date.iso",
      text: LocalText,
      "replyTo?": SourceMessageRef,
      "mediaHandle?": OpaqueId,
      "originalMessageAt?": OriginalMessageTime,
    }).narrow(
      (
        event: r<{
          source: { chat: { network: string } };
          sourceTimestamp: string;
          originalMessageAt?: string;
        }>,
      ) =>
        event.originalMessageAt === undefined ||
        (event.source.chat.network === "whatsapp" &&
          event.originalMessageAt === event.sourceTimestamp),
    ),
  )
  .or({
    "+": "reject",
    version: "1",
    kind: "'message_changed'",
    sequence: LocalSequence,
    eventId: OpaqueId,
    connectionId: OpaqueId,
    generation: OpaqueId,
    source: SourceMessageRef,
    change: "'edit' | 'delete'",
    "observedAt?": "string.date.iso",
    "text?": LocalText,
  })
  .or({
    "+": "reject",
    version: "1",
    kind: "'command_status'",
    sequence: LocalSequence,
    connectionId: OpaqueId,
    generation: OpaqueId,
    commandId: OpaqueId,
    status:
      "'queued' | 'source_confirmed' | 'retryable_failure' | 'permanent_failure' | 'outcome_unknown'",
  })
  .or({
    "+": "reject",
    version: "1",
    kind: "'history_coverage'",
    sequence: LocalSequence,
    connectionId: OpaqueId,
    generation: OpaqueId,
    chat: CanonicalChatRef,
    status:
      "'paging' | 'more_available' | 'source_exhausted' | 'source_limited' | 'failed'",
  });

export type LocalConnectorEvent = typeof LocalConnectorEvent.infer;

export const LocalEventPage = type({
  "+": "reject",
  version: "1",
  connectionId: OpaqueId,
  generation: OpaqueId,
  events: LocalConnectorEvent.array().atMostLength(MAX_LOCAL_PAGE_EVENTS),
  "next?": LocalSequence,
});

export type LocalEventPage = typeof LocalEventPage.infer;

export const LocalRecentEventPage = type({
  "+": "reject",
  version: "1",
  connectionId: OpaqueId,
  generation: OpaqueId,
  accountId: OpaqueId,
  events: LocalConnectorEvent.array().atMostLength(MAX_LOCAL_PAGE_EVENTS),
  "nextOlderThan?": LocalRecentSequence,
});

export type LocalRecentEventPage = typeof LocalRecentEventPage.infer;

export const LocalSendCommand = type({
  "+": "reject",
  version: "1",
  connectionId: OpaqueId,
  generation: OpaqueId,
  commandId: OpaqueId,
  chat: CanonicalChatRef,
  text: LocalText,
  "replyTo?": SourceMessageRef,
});

export type LocalSendCommand = typeof LocalSendCommand.infer;

export const MAX_LOCAL_SEND_RECORDS = 16;
export const MAX_LOCAL_SEND_PAGE_BYTES = 1_000_000;
export const LocalSendStatusName = type(
  "'queued' | 'source_confirmed' | 'retryable_failure' | 'permanent_failure' | 'outcome_unknown'",
);
export const LocalSendCursor = type({
  "+": "reject",
  version: "1",
  connectionId: OpaqueId,
  generation: OpaqueId,
  chat: CanonicalChatRef,
  beforeSequence: LocalRecentSequence,
});
export type LocalSendCursor = typeof LocalSendCursor.infer;
const LocalSendCanonicalEvent = LocalConnectorEvent.narrow(
  (
    event: r<LocalConnectorEvent>,
  ): event is Extract<
    LocalConnectorEvent,
    { kind: "message" | "message_changed" }
  > =>
    event.kind === "message" ||
    (event.kind === "message_changed" && event.change === "edit"),
);
export const LocalSendDisplay = type({
  "+": "reject",
  kind: "'provisional'",
  text: LocalText,
  "replyTo?": SourceMessageRef,
})
  .or({
    "+": "reject",
    kind: "'canonical'",
    event: LocalSendCanonicalEvent,
    canReply: "boolean",
  })
  .or({
    "+": "reject",
    kind: "'removed'",
    source: SourceMessageRef,
  });
export const LocalSendRecord = type({
  "+": "reject",
  commandId: OpaqueId,
  sourceTransactionId: OpaqueId,
  eventId: OpaqueId,
  sequence: LocalRecentSequence,
  submittedAt: "string.date.iso",
  dispatchStarted: "boolean",
  status: LocalSendStatusName,
  display: LocalSendDisplay,
});
export type LocalSendRecord = typeof LocalSendRecord.infer;
const LocalSendEnvelope = {
  version: "1",
  connectionId: OpaqueId,
  generation: OpaqueId,
  chat: CanonicalChatRef,
} as const;
export const LocalSendStatus = type({
  "+": "reject",
  ...LocalSendEnvelope,
  kind: "'saved'",
  record: LocalSendRecord,
}).or({
  "+": "reject",
  ...LocalSendEnvelope,
  kind: "'absent'",
  commandId: OpaqueId,
});
export type LocalSendStatus = typeof LocalSendStatus.infer;
export const LocalSendPage = type({
  "+": "reject",
  ...LocalSendEnvelope,
  items: LocalSendRecord.array().atMostLength(MAX_LOCAL_SEND_RECORDS),
  nextCursor: LocalSendCursor.or("null"),
});
export type LocalSendPage = typeof LocalSendPage.infer;
export const LocalReplyTarget = type({
  "+": "reject",
  ...LocalSendEnvelope,
  source: SourceMessageRef,
  kind: "'observed'",
  event: LocalSendCanonicalEvent,
  canReply: "boolean",
})
  .or({
    "+": "reject",
    ...LocalSendEnvelope,
    source: SourceMessageRef,
    kind: "'accepted_local_send'",
    commandId: OpaqueId,
    text: LocalText,
  })
  .or({
    "+": "reject",
    ...LocalSendEnvelope,
    source: SourceMessageRef,
    kind: "'unavailable'",
  });
export type LocalReplyTarget = typeof LocalReplyTarget.infer;
export const MAX_LOCAL_REPLY_TARGET_BYTES = 262_144;

export const LocalHistoryPageRequest = type({
  "+": "reject",
  version: "1",
  connectionId: OpaqueId,
  generation: OpaqueId,
  chat: CanonicalChatRef,
  requestId: OpaqueId,
  expectedCheckpoint: OpaqueId.or("null"),
  maxMessages: type("number.integer > 0").atMost(MAX_HISTORY_REQUEST_MESSAGES),
});

export type LocalHistoryPageRequest = typeof LocalHistoryPageRequest.infer;

export const LocalHistoryCancel = type({
  "+": "reject",
  version: "1",
  connectionId: OpaqueId,
  generation: OpaqueId,
  chat: CanonicalChatRef,
  requestId: OpaqueId,
});

export type LocalHistoryCancel = typeof LocalHistoryCancel.infer;

const LocalHistoryAvailability = type({
  "+": "reject",
  kind: "'unknown' | 'more_available' | 'source_exhausted'",
}).or({
  "+": "reject",
  kind: "'source_limited'",
  reasonCode: OpaqueId,
});

const LocalHistoryRequestState = type({
  "+": "reject",
  requestId: OpaqueId,
  status:
    "'queued' | 'running' | 'waiting_for_source' | 'cancelled' | 'interrupted'",
})
  .or({
    "+": "reject",
    requestId: OpaqueId,
    status: "'accepted'",
    resultingCheckpointId: OpaqueId,
    acceptedMessages: NonnegativeCount,
    duplicateMessages: NonnegativeCount,
    "oldestObservedAt?": "string.date.iso",
    "newestObservedAt?": "string.date.iso",
  })
  .or({
    "+": "reject",
    requestId: OpaqueId,
    status: "'failed'",
    errorCode: OpaqueId,
    retryable: "boolean",
  });

export const LocalHistoryState = type({
  "+": "reject",
  version: "1",
  connectionId: OpaqueId,
  generation: OpaqueId,
  chat: CanonicalChatRef,
  checkpointId: OpaqueId.or("null"),
  availability: LocalHistoryAvailability,
  request: LocalHistoryRequestState.or("null"),
});

export type LocalHistoryState = typeof LocalHistoryState.infer;

export const WhatsAppLoginStatus = type({
  "+": "reject",
  version: "1",
  attemptId: OpaqueId,
  status: "'starting'",
})
  .or({
    "+": "reject",
    version: "1",
    attemptId: OpaqueId,
    status: "'phone_number_required'",
  })
  .or({
    "+": "reject",
    version: "1",
    attemptId: OpaqueId,
    status: "'pairing_code_ready'",
    pairingCode: type("string").matching(
      /^[1-9A-HJ-NP-TV-Z]{4}-[1-9A-HJ-NP-TV-Z]{4}$/,
    ),
  })
  .or({
    "+": "reject",
    version: "1",
    attemptId: OpaqueId,
    status: "'linked'",
    accountId: OpaqueId,
  })
  .or({
    "+": "reject",
    version: "1",
    attemptId: OpaqueId,
    status: "'failed'",
    code: "'source_login_failed' | 'unsupported_auth_step' | 'invalid_phone_number' | 'rate_limited' | 'source_timeout' | 'source_disconnected'",
  });

export type WhatsAppLoginStatus = typeof WhatsAppLoginStatus.infer;

export const WhatsAppPhoneNumber =
  type("string").matching(/^\+[1-9][0-9]{6,14}$/);

export const MAX_META_LOGIN_FIELDS = 4;
export const MAX_META_LOGIN_OPTIONS = 20;
export const MAX_META_LOGIN_INSTRUCTIONS_LENGTH = 512;
export const MAX_META_LOGIN_LABEL_LENGTH = 128;
export const MAX_META_LOGIN_VALUE_LENGTH = 2048;

const MetaLoginNetwork = type("'instagram' | 'facebook_messenger'");
const MetaLoginLabel = type("string > 0").atMostLength(
  MAX_META_LOGIN_LABEL_LENGTH,
);
const MetaLoginOption = type({
  "+": "reject",
  id: OpaqueId,
  label: MetaLoginLabel,
});
const MetaLoginField = type({
  "+": "reject",
  id: OpaqueId,
  type: "'identifier' | 'password' | 'verification_code'",
  label: MetaLoginLabel,
})
  .or({
    "+": "reject",
    id: OpaqueId,
    type: "'select'",
    label: MetaLoginLabel,
    options: MetaLoginOption.array()
      .atLeastLength(1)
      .atMostLength(MAX_META_LOGIN_OPTIONS),
  })
  .array()
  .atMostLength(MAX_META_LOGIN_FIELDS);

const MetaLoginEnvelope = {
  version: "1",
  connectionId: OpaqueId,
  generation: OpaqueId,
  network: MetaLoginNetwork,
  attemptId: OpaqueId,
} as const;

export const MetaLoginStatus = type({
  "+": "reject",
  ...MetaLoginEnvelope,
  status: "'starting'",
})
  .or({
    "+": "reject",
    ...MetaLoginEnvelope,
    status: "'input_required'",
    stepToken: OpaqueId,
    instructions: type("string").atMostLength(
      MAX_META_LOGIN_INSTRUCTIONS_LENGTH,
    ),
    fields: MetaLoginField,
    canGoBack: "boolean",
  })
  .or({
    "+": "reject",
    ...MetaLoginEnvelope,
    status: "'waiting_for_approval'",
  })
  .or({
    "+": "reject",
    ...MetaLoginEnvelope,
    status: "'linked'",
    accountId: OpaqueId,
  })
  .or({
    "+": "reject",
    ...MetaLoginEnvelope,
    status: "'cancelling' | 'cancelled'",
  })
  .or({
    "+": "reject",
    ...MetaLoginEnvelope,
    status: "'failed'",
    code: "'source_login_failed' | 'unsupported_auth_step' | 'rate_limited' | 'source_timeout' | 'source_disconnected'",
  });

export type MetaLoginStatus = typeof MetaLoginStatus.infer;

export const MetaLoginSubmission = type({
  "+": "reject",
  ...MetaLoginEnvelope,
  stepToken: OpaqueId,
  fields: type({
    "+": "reject",
    id: OpaqueId,
    value: type("string").atMostLength(MAX_META_LOGIN_VALUE_LENGTH),
  })
    .array()
    .atMostLength(MAX_META_LOGIN_FIELDS),
});

export type MetaLoginSubmission = typeof MetaLoginSubmission.infer;
