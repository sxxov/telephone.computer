import {
  NATIVE_CHANGE_CHAT_KEYS_MAX,
  NATIVE_REQUEST_MAX_BYTES,
  NATIVE_UNREAD_COUNT_MAX,
} from "../limits";
import {
  ChatSummary,
  GetProfilesRequest,
  GetProfilesResponse,
  ListChatsRequest,
  ListChatsResponse,
  LocalChange,
  Profile,
  ReadTimelineRequest,
  ReadTimelineResponse,
  ReplyReference,
  TimelineEvent,
} from "./read-model";

/**
 * The one schema of the native bridge. `scripts/gen-native.ts` generates the
 * Go structs and dispatcher and the typed TS client from it.
 */
export const nativeBridge = {
  methods: {
    listChats: { request: ListChatsRequest, response: ListChatsResponse },
    readTimeline: {
      request: ReadTimelineRequest,
      response: ReadTimelineResponse,
    },
    getProfiles: { request: GetProfilesRequest, response: GetProfilesResponse },
  },
  events: { onReadModelChange: LocalChange },
  types: {
    chatSummary: ChatSummary,
    localChange: LocalChange,
    profile: Profile,
    replyReference: ReplyReference,
    timelineEvent: TimelineEvent,
  },
  constants: {
    nativeChangeChatKeysMax: NATIVE_CHANGE_CHAT_KEYS_MAX,
    nativeRequestMaxBytes: NATIVE_REQUEST_MAX_BYTES,
    nativeUnreadCountMax: NATIVE_UNREAD_COUNT_MAX,
  },
} as const;
