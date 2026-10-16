import {
  BACKGROUND_SYNC_BUDGET_MS,
  CHAT_REGISTRATION_MAX,
  MAX_CONTEXT_CALL_BYTES,
  MAX_CONTEXT_CALL_MS,
  MAX_CONTEXT_RESULT_BYTES,
  MAX_FRAME_BYTES,
  MAX_FRAME_EVENTS,
  MAX_HISTORY_RUN_WINDOWS,
  MAX_SOURCE_STATUS_MESSAGES,
  NATIVE_AVATAR_SWEEP_GRACE_MS,
  NATIVE_CHANGE_CHAT_KEYS_MAX,
  NATIVE_FILE_NAME_MAX_LENGTH,
  NATIVE_MEDIA_CACHE_MAX_BYTES,
  NATIVE_MEDIA_MAX_BYTES,
  NATIVE_MEDIA_READ_TIMEOUT_MS,
  NATIVE_MEDIA_READS_MAX,
  NATIVE_PROFILE_REFS_MAX,
  NATIVE_ACCOUNT_QUIET_DAYS,
  NATIVE_RATE_LIMIT_BACKOFF_BASE_MS,
  NATIVE_RATE_LIMIT_BACKOFF_MAX_MS,
  NATIVE_REQUEST_MAX_BYTES,
  NATIVE_SEARCH_PAGE_MAX,
  NATIVE_SEND_ATTACHMENT_MAX_BYTES,
  NATIVE_SEND_ATTACHMENT_TIMEOUT_MS,
  NATIVE_SEND_PAGE_MAX,
  NATIVE_SEND_QUEUE_WAIT_MS,
  NATIVE_SEND_SPACING_MS,
  NATIVE_UNLINK_LOGOUT_TIMEOUT_MS,
  NATIVE_UNLINK_TIMEOUT_MS,
  NATIVE_UNREAD_COUNT_MAX,
  SUGGEST_CONTEXT_MESSAGES,
} from "../limits";
import { ReadAccountStatusRequest, ReadAccountStatusResponse } from "./account";
import {
  ClearPushRegistrationRequest,
  ClearPushRegistrationResponse,
  EmptyPlatformRequest,
  NotificationSettings,
  PrepareLocalDatabaseDirectoryResponse,
  ReadDeviceSecurityResponse,
  ReadPushTokenResponse,
  ScheduleBackgroundSyncRequest,
  ScheduleBackgroundSyncResponse,
  SetNotificationFocusRequest,
  SetNotificationFocusResponse,
  SetNotificationSettingsRequest,
  SetPushRegistrationRequest,
  SetPushRegistrationResponse,
} from "./device";
import {
  JobDraft,
  JobStreamState,
  ReadJobStreamRequest,
  RefinedDraft,
  StreamJobRequest,
} from "./jobs";
import {
  ClearMediaCacheRequest,
  ClearMediaCacheResponse,
  MediaChange,
  ReadMediaRequest,
  ReadMediaResponse,
} from "./media";
import {
  MetaLoginAttemptRequest,
  MetaLoginField,
  MetaLoginOption,
  MetaLoginStep,
  MetaLoginStepChange,
  StartMetaLoginRequest,
  SubmitMetaLoginStepRequest,
} from "./meta-login";
import {
  EndPairingCodeRequest,
  EndPairingCodeResponse,
  OpenWhatsAppResponse,
  ShowPairingCodeRequest,
  ShowPairingCodeResponse,
} from "./pairing";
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
import { RegisterSourcePushRequest, RegisterSourcePushResponse } from "./push";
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
  SendAttachmentRequest,
  SendAttachmentSummary,
  SendFile,
  SendLocation,
  SendMessageRequest,
  SendMessageResponse,
  SendRecord,
  SendReply,
} from "./send";
import {
  ReadImportCoverageRequest,
  ReadImportCoverageResponse,
  ReadSyncStatusRequest,
  ReadSyncStatusResponse,
  ResumeSyncRequest,
  SyncStatusChange,
} from "./sync";
import {
  EraseLocalDataRequest,
  UnlinkAccountRequest,
  UnlinkResponse,
} from "./unlink";

/**
 * The one schema of the native bridge. `scripts/gen-native.ts` generates the
 * Go structs and dispatcher and the typed TS client from it. `platform`
 * methods are answered by Swift and Kotlin themselves, with no connector open,
 * so only their TS client is generated.
 */
export const nativeBridge = {
  methods: {
    listChats: { request: ListChatsRequest, response: ListChatsResponse },
    readTimeline: {
      request: ReadTimelineRequest,
      response: ReadTimelineResponse,
    },
    getProfiles: { request: GetProfilesRequest, response: GetProfilesResponse },
    readMedia: { request: ReadMediaRequest, response: ReadMediaResponse },
    clearMediaCache: {
      request: ClearMediaCacheRequest,
      response: ClearMediaCacheResponse,
    },
    sendMessage: { request: SendMessageRequest, response: SendMessageResponse },
    sendAttachment: {
      request: SendAttachmentRequest,
      response: SendMessageResponse,
    },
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
    readSyncStatus: {
      request: ReadSyncStatusRequest,
      response: ReadSyncStatusResponse,
    },
    resumeSync: {
      request: ResumeSyncRequest,
      response: ReadSyncStatusResponse,
    },
    readAccountStatus: {
      request: ReadAccountStatusRequest,
      response: ReadAccountStatusResponse,
    },
    readImportCoverage: {
      request: ReadImportCoverageRequest,
      response: ReadImportCoverageResponse,
    },
    unlinkAccount: { request: UnlinkAccountRequest, response: UnlinkResponse },
    eraseLocalData: {
      request: EraseLocalDataRequest,
      response: UnlinkResponse,
    },
    streamJob: { request: StreamJobRequest, response: JobStreamState },
    readJobStream: { request: ReadJobStreamRequest, response: JobStreamState },
    startMetaLogin: { request: StartMetaLoginRequest, response: MetaLoginStep },
    readMetaLoginStep: {
      request: MetaLoginAttemptRequest,
      response: MetaLoginStep,
    },
    submitMetaLoginStep: {
      request: SubmitMetaLoginStepRequest,
      response: MetaLoginStep,
    },
    cancelMetaLogin: {
      request: MetaLoginAttemptRequest,
      response: MetaLoginStep,
    },
    registerSourcePush: {
      request: RegisterSourcePushRequest,
      response: RegisterSourcePushResponse,
    },
  },
  platform: {
    readDeviceSecurity: {
      request: EmptyPlatformRequest,
      response: ReadDeviceSecurityResponse,
    },
    prepareLocalDatabaseDirectory: {
      request: EmptyPlatformRequest,
      response: PrepareLocalDatabaseDirectoryResponse,
    },
    readPushToken: {
      request: EmptyPlatformRequest,
      response: ReadPushTokenResponse,
    },
    setPushRegistration: {
      request: SetPushRegistrationRequest,
      response: SetPushRegistrationResponse,
    },
    clearPushRegistration: {
      request: ClearPushRegistrationRequest,
      response: ClearPushRegistrationResponse,
    },
    setNotificationFocus: {
      request: SetNotificationFocusRequest,
      response: SetNotificationFocusResponse,
    },
    readNotificationSettings: {
      request: EmptyPlatformRequest,
      response: NotificationSettings,
    },
    setNotificationSettings: {
      request: SetNotificationSettingsRequest,
      response: NotificationSettings,
    },
    scheduleBackgroundSync: {
      request: ScheduleBackgroundSyncRequest,
      response: ScheduleBackgroundSyncResponse,
    },
    showPairingCode: {
      request: ShowPairingCodeRequest,
      response: ShowPairingCodeResponse,
    },
    endPairingCode: {
      request: EndPairingCodeRequest,
      response: EndPairingCodeResponse,
    },
    openWhatsApp: {
      request: EmptyPlatformRequest,
      response: OpenWhatsAppResponse,
    },
  },
  events: {
    onReadModelChange: LocalChange,
    onSyncStatusChange: SyncStatusChange,
    onMetaLoginStep: MetaLoginStepChange,
    onMediaChange: MediaChange,
  },
  types: {
    accountStatus: ReadAccountStatusResponse,
    chatSummary: ChatSummary,
    jobDraft: JobDraft,
    jobStreamState: JobStreamState,
    localChange: LocalChange,
    mediaChange: MediaChange,
    messageRef: MessageRef,
    metaLoginAttempt: MetaLoginAttemptRequest,
    metaLoginField: MetaLoginField,
    metaLoginOption: MetaLoginOption,
    metaLoginStep: MetaLoginStep,
    metaLoginStepChange: MetaLoginStepChange,
    profile: Profile,
    refinedDraft: RefinedDraft,
    replyReference: ReplyReference,
    searchMatch: SearchMatch,
    syncStatus: ReadSyncStatusResponse,
    syncStatusChange: SyncStatusChange,
    sendAttachmentSummary: SendAttachmentSummary,
    sendFile: SendFile,
    sendLocation: SendLocation,
    sendRecord: SendRecord,
    sendReply: SendReply,
    timelineEvent: TimelineEvent,
  },
  constants: {
    backgroundSyncBudgetMs: BACKGROUND_SYNC_BUDGET_MS,
    chatRegistrationMax: CHAT_REGISTRATION_MAX,
    maxContextCallBytes: MAX_CONTEXT_CALL_BYTES,
    maxContextCallMs: MAX_CONTEXT_CALL_MS,
    maxContextResultBytes: MAX_CONTEXT_RESULT_BYTES,
    maxFrameBytes: MAX_FRAME_BYTES,
    maxFrameEvents: MAX_FRAME_EVENTS,
    maxHistoryRunWindows: MAX_HISTORY_RUN_WINDOWS,
    maxSourceStatusMessages: MAX_SOURCE_STATUS_MESSAGES,
    nativeAccountQuietDays: NATIVE_ACCOUNT_QUIET_DAYS,
    nativeAvatarSweepGraceMs: NATIVE_AVATAR_SWEEP_GRACE_MS,
    nativeChangeChatKeysMax: NATIVE_CHANGE_CHAT_KEYS_MAX,
    nativeFileNameMaxLength: NATIVE_FILE_NAME_MAX_LENGTH,
    nativeMediaCacheMaxBytes: NATIVE_MEDIA_CACHE_MAX_BYTES,
    nativeMediaMaxBytes: NATIVE_MEDIA_MAX_BYTES,
    nativeMediaReadTimeoutMs: NATIVE_MEDIA_READ_TIMEOUT_MS,
    nativeMediaReadsMax: NATIVE_MEDIA_READS_MAX,
    nativeProfileRefsMax: NATIVE_PROFILE_REFS_MAX,
    nativeRateLimitBackoffBaseMs: NATIVE_RATE_LIMIT_BACKOFF_BASE_MS,
    nativeRateLimitBackoffMaxMs: NATIVE_RATE_LIMIT_BACKOFF_MAX_MS,
    nativeRequestMaxBytes: NATIVE_REQUEST_MAX_BYTES,
    nativeSearchPageMax: NATIVE_SEARCH_PAGE_MAX,
    nativeSendAttachmentMaxBytes: NATIVE_SEND_ATTACHMENT_MAX_BYTES,
    nativeSendAttachmentTimeoutMs: NATIVE_SEND_ATTACHMENT_TIMEOUT_MS,
    nativeSendPageMax: NATIVE_SEND_PAGE_MAX,
    nativeSendQueueWaitMs: NATIVE_SEND_QUEUE_WAIT_MS,
    nativeSendSpacingMs: NATIVE_SEND_SPACING_MS,
    nativeUnlinkLogoutTimeoutMs: NATIVE_UNLINK_LOGOUT_TIMEOUT_MS,
    nativeUnlinkTimeoutMs: NATIVE_UNLINK_TIMEOUT_MS,
    nativeUnreadCountMax: NATIVE_UNREAD_COUNT_MAX,
    suggestContextMessages: SUGGEST_CONTEXT_MESSAGES,
  },
} as const;
