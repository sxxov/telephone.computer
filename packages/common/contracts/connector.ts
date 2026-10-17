import { type } from "arktype";

import {
  CanonicalChatRef,
  OpaqueId,
  SourceMessageRef,
  SourceNetwork,
} from "./source";

export const MAX_LOCAL_PAGE_EVENTS = 100;
export const MAX_LOCAL_TEXT_LENGTH = 32_000;

const LocalSequence = type("string").matching(/^[1-9][0-9]{0,19}$/);
export const LocalRecentSequence = type("string")
  .matching(/^[1-9][0-9]{0,18}$/)
  .narrow(
    (value: r<string>) => value.length < 19 || value <= "9223372036854775807",
  );
const LocalText = type("string").atMostLength(MAX_LOCAL_TEXT_LENGTH);

export const LocalConnection = type({
  "+": "reject",
  version: "1",
  network: SourceNetwork,
  connectionId: OpaqueId,
  generation: OpaqueId,
});

export type LocalConnection = typeof LocalConnection.infer;

export const MAX_LINKED_ACCOUNT_PAGE = 100;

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

const LocalConnectorEvent = type({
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

/** WhatsApp's phone pairing code: 8 characters shown as two groups of 4. */
export const WhatsAppPairingCode = type("string").matching(
  /^[1-9A-HJ-NP-TV-Z]{4}-[1-9A-HJ-NP-TV-Z]{4}$/,
);

/**
 * One step of the phone-code login. A `failed` login says why: `source_timeout`
 * is the code's time running out (WhatsApp or the connector's own bound), and
 * `source_no_answer` is a step before the code that got no answer within its
 * budget (C131), such as WhatsApp not responding to the request for a code.
 */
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
    pairingCode: WhatsAppPairingCode,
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
    code: "'source_login_failed' | 'unsupported_auth_step' | 'invalid_phone_number' | 'rate_limited' | 'source_timeout' | 'source_no_answer' | 'source_disconnected'",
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
