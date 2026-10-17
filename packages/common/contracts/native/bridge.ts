import { nativeConstants } from "./bridge-constants";
import { nativeMethods } from "./bridge-methods";
import {
  ReadAccountProfileRequest,
  ReadAccountProfileResponse,
  ReadAccountStatusRequest,
  ReadAccountStatusResponse,
} from "./account";
import {
  ActionResponse,
  ChatDisappearing,
  ChatPermissions,
  ChatReactions,
  LeaveChatRequest,
  ReadChatFeaturesRequest,
  ReadChatFeaturesResponse,
  ReadInviteLinkRequest,
  ReadInviteLinkResponse,
} from "./chat-features";
import {
  ClearPushRegistrationRequest,
  ClearPushRegistrationResponse,
  EmptyPlatformRequest,
  NotificationAuthorization,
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
  GalleryCounts,
  GalleryItem,
  ReadGalleryRequest,
  ReadGalleryResponse,
} from "./gallery";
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
  ReadMediaCacheSizeRequest,
  ReadMediaCacheSizeResponse,
  ReadMediaRequest,
  ReadMediaResponse,
} from "./media";
import {
  GroupMember,
  ReadMembersRequest,
  ReadMembersResponse,
} from "./members";
import {
  MessageReactions,
  MessageReceipt,
  MessageReceipts,
  ReactionCount,
  ReactToMessageRequest,
  ReadMessageInfoRequest,
  ReadMessageInfoResponse,
  ReadReactionsRequest,
  ReadReactionsResponse,
  ReadStarredRequest,
  ReadStarredResponse,
  ReadStarsRequest,
  ReadStarsResponse,
  StarMessageRequest,
} from "./message-actions";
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
  CountMutedChatsRequest,
  CountMutedChatsResponse,
  GetProfilesRequest,
  GetProfilesResponse,
  ListChatsRequest,
  ListChatsResponse,
  LocalChange,
  Profile,
  ReadMessagesRequest,
  ReadMessagesResponse,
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
  ReadSetupStatusRequest,
  ReadSetupStatusResponse,
  ReportSetupFactRequest,
  SetupCount,
  SetupFact,
  SetupStatusChange,
} from "./setup";
import {
  ListSendsRequest,
  ListSendsResponse,
  MessageRef,
  ReadReplyTargetRequest,
  ReadReplyTargetResponse,
  ReadSendCapabilityRequest,
  ReadSendCapabilityResponse,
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
  methods: nativeMethods,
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
    // iOS answers both, with the system's authorization for alerts, sounds and
    // badges; Android answers the read, and asks through PermissionsAndroid.
    readNotificationAuthorization: {
      request: EmptyPlatformRequest,
      response: NotificationAuthorization,
    },
    requestNotificationAuthorization: {
      request: EmptyPlatformRequest,
      response: NotificationAuthorization,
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
    onSetupStatusChange: SetupStatusChange,
    onMetaLoginStep: MetaLoginStepChange,
    onMediaChange: MediaChange,
  },
  types: {
    accountStatus: ReadAccountStatusResponse,
    chatDisappearing: ChatDisappearing,
    chatPermissions: ChatPermissions,
    chatReactions: ChatReactions,
    chatSummary: ChatSummary,
    galleryCounts: GalleryCounts,
    galleryItem: GalleryItem,
    groupMember: GroupMember,
    jobDraft: JobDraft,
    jobStreamState: JobStreamState,
    localChange: LocalChange,
    mediaChange: MediaChange,
    messageReactions: MessageReactions,
    messageReceipt: MessageReceipt,
    messageReceipts: MessageReceipts,
    messageRef: MessageRef,
    metaLoginAttempt: MetaLoginAttemptRequest,
    metaLoginField: MetaLoginField,
    metaLoginOption: MetaLoginOption,
    metaLoginStep: MetaLoginStep,
    metaLoginStepChange: MetaLoginStepChange,
    profile: Profile,
    reactionCount: ReactionCount,
    refinedDraft: RefinedDraft,
    replyReference: ReplyReference,
    searchMatch: SearchMatch,
    syncStatus: ReadSyncStatusResponse,
    syncStatusChange: SyncStatusChange,
    setupCount: SetupCount,
    setupFact: SetupFact,
    setupStatus: ReadSetupStatusResponse,
    setupStatusChange: SetupStatusChange,
    sendAttachmentSummary: SendAttachmentSummary,
    sendFile: SendFile,
    sendLocation: SendLocation,
    sendRecord: SendRecord,
    sendReply: SendReply,
    timelineEvent: TimelineEvent,
  },
  constants: nativeConstants,
} as const;
