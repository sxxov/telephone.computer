import {
  NATIVE_CHANGE_CHAT_KEYS_MAX,
  NATIVE_REQUEST_MAX_BYTES,
  NATIVE_SEARCH_PAGE_MAX,
  NATIVE_SEND_PAGE_MAX,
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
import {
  SearchMatch,
  SearchMessagesRequest,
  SearchMessagesResponse,
} from "./search";
import {
  ListSendsRequest,
  ListSendsResponse,
  MessageRef,
  ReadReplyTargetRequest,
  ReadReplyTargetResponse,
  ReadSendStatusRequest,
  ReadSendStatusResponse,
  SendMessageRequest,
  SendMessageResponse,
  SendRecord,
  SendReply,
} from "./send";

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
    sendMessage: { request: SendMessageRequest, response: SendMessageResponse },
    readSendStatus: {
      request: ReadSendStatusRequest,
      response: ReadSendStatusResponse,
    },
    listSends: { request: ListSendsRequest, response: ListSendsResponse },
    readReplyTarget: {
      request: ReadReplyTargetRequest,
      response: ReadReplyTargetResponse,
    },
    searchMessages: {
      request: SearchMessagesRequest,
      response: SearchMessagesResponse,
    },
  },
  events: { onReadModelChange: LocalChange },
  types: {
    chatSummary: ChatSummary,
    localChange: LocalChange,
    messageRef: MessageRef,
    profile: Profile,
    replyReference: ReplyReference,
    searchMatch: SearchMatch,
    sendRecord: SendRecord,
    sendReply: SendReply,
    timelineEvent: TimelineEvent,
  },
  constants: {
    nativeChangeChatKeysMax: NATIVE_CHANGE_CHAT_KEYS_MAX,
    nativeRequestMaxBytes: NATIVE_REQUEST_MAX_BYTES,
    nativeSearchPageMax: NATIVE_SEARCH_PAGE_MAX,
    nativeSendPageMax: NATIVE_SEND_PAGE_MAX,
    nativeUnreadCountMax: NATIVE_UNREAD_COUNT_MAX,
  },
} as const;
