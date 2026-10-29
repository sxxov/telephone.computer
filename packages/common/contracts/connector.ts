import { type } from "arktype";

import {
  CanonicalChatRef,
  OpaqueId,
  SourceMessageRef,
  SourceNetwork,
} from "./source";

export const MAX_LOCAL_PAGE_EVENTS = 100;
/**
 * WhatsApp's own longest message is 65,536 characters (C150): no real message is refused. A character is at most two
 * UTF-16 units, so a string of that many characters is at most 131,072 long, and four UTF-8 bytes, so 262,144 bytes.
 */
export const MAX_LOCAL_TEXT_LENGTH = 131_072;
export const MAX_LOCAL_TEXT_BYTES = 262_144;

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

const MAX_META_WEB_URL_LENGTH = 512;
const MAX_META_WEB_PATTERN_LENGTH = 512;
const MAX_META_WEB_AGENT_LENGTH = 512;
const MAX_META_WEB_DOMAINS = 4;
const MAX_META_WEB_DOMAIN_LENGTH = 64;

const MetaLoginNetwork = type("'instagram' | 'facebook_messenger'");

/**
 * The provider's own sign-in page, for the window the app opens on it: the
 * address to load, the browser identity the connector asks for, the pattern
 * of the address that means the person is signed in, and the registered
 * domains the window may open. Never a cookie: the window's cookies are read
 * on the phone by the connector and go nowhere else.
 */
export const MetaWebPage = type({
  "+": "reject",
  url: type("string")
    .matching(/^https:\/\/\S+$/)
    .atMostLength(MAX_META_WEB_URL_LENGTH),
  "userAgent?": type("string > 0").atMostLength(MAX_META_WEB_AGENT_LENGTH),
  finishedPattern: type("string > 0").atMostLength(MAX_META_WEB_PATTERN_LENGTH),
  domains: type("string > 0")
    .atMostLength(MAX_META_WEB_DOMAIN_LENGTH)
    .array()
    .atLeastLength(1)
    .atMostLength(MAX_META_WEB_DOMAINS),
});
export type MetaWebPage = typeof MetaWebPage.infer;

const MetaLoginEnvelope = {
  version: "1",
  connectionId: OpaqueId,
  generation: OpaqueId,
  network: MetaLoginNetwork,
  attemptId: OpaqueId,
} as const;

/**
 * Where an Instagram or Messenger sign-in is. `web_login_required` is the
 * provider's page: the person signs in on it, and `stepToken` names the one
 * step to finish; a finish before the window holds the sign-in answers with
 * the same step and the `not_signed_in` notice.
 */
export const MetaLoginStatus = type({
  "+": "reject",
  ...MetaLoginEnvelope,
  status: "'starting'",
})
  .or({
    "+": "reject",
    ...MetaLoginEnvelope,
    status: "'web_login_required'",
    stepToken: OpaqueId,
    web: MetaWebPage,
    "notice?": "'not_signed_in'",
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
    code: "'source_login_failed' | 'unsupported_auth_step' | 'checkpoint' | 'rate_limited' | 'source_timeout' | 'source_disconnected'",
  });

export type MetaLoginStatus = typeof MetaLoginStatus.infer;
