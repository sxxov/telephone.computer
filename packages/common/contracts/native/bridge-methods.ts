import { RegisterSourcePushRequest, RegisterSourcePushResponse } from "./push";
import {
  ReadAccountProfileRequest,
  ReadAccountProfileResponse,
  ReadAccountStatusRequest,
  ReadAccountStatusResponse,
} from "./account";
import {
  ActionResponse,
  LeaveChatRequest,
  ReadChatFeaturesRequest,
  ReadChatFeaturesResponse,
  ReadInviteLinkRequest,
  ReadInviteLinkResponse,
} from "./chat-features";
import { ReadGalleryRequest, ReadGalleryResponse } from "./gallery";
import { JobStreamState, ReadJobStreamRequest, StreamJobRequest } from "./jobs";
import {
  ClearMediaCacheRequest,
  ClearMediaCacheResponse,
  ReadMediaCacheSizeRequest,
  ReadMediaCacheSizeResponse,
  ReadMediaRequest,
  ReadMediaResponse,
} from "./media";
import { ReadMembersRequest, ReadMembersResponse } from "./members";
import {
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
  MetaLoginStep,
  StartMetaLoginRequest,
  SubmitMetaLoginStepRequest,
} from "./meta-login";
import {
  CountMutedChatsRequest,
  CountMutedChatsResponse,
  GetProfilesRequest,
  GetProfilesResponse,
  ListChatsRequest,
  ListChatsResponse,
  MarkChatReadRequest,
  ReadMessagesRequest,
  ReadMessagesResponse,
  ReadTimelineRequest,
  ReadTimelineResponse,
} from "./read-model";
import { SearchMessagesRequest, SearchMessagesResponse } from "./search";
import {
  ReadSetupStatusRequest,
  ReadSetupStatusResponse,
  ReportSetupFactRequest,
} from "./setup";
import {
  ListSendsRequest,
  ListSendsResponse,
  ReadReplyTargetRequest,
  ReadReplyTargetResponse,
  ReadSendCapabilityRequest,
  ReadSendCapabilityResponse,
  ReadSendStatusRequest,
  ReadSendStatusResponse,
  SendAttachmentRequest,
  SendMessageRequest,
  SendMessageResponse,
} from "./send";
import {
  ReadChatCoverageRequest,
  ReadChatCoverageResponse,
  ReadImportCoverageRequest,
  ReadImportCoverageResponse,
  ReadSyncStatusRequest,
  ReadSyncStatusResponse,
  ResumeSyncRequest,
} from "./sync";
import {
  EraseLocalDataRequest,
  UnlinkAccountRequest,
  UnlinkResponse,
} from "./unlink";

/**
 * The native bridge's connector methods: each has a request and a response schema,
 * from which `scripts/gen-native.ts` generates the Go dispatcher and the typed TS client.
 */
export const nativeMethods = {
  listChats: { request: ListChatsRequest, response: ListChatsResponse },
  readTimeline: {
    request: ReadTimelineRequest,
    response: ReadTimelineResponse,
  },
  readMessages: {
    request: ReadMessagesRequest,
    response: ReadMessagesResponse,
  },
  markChatRead: { request: MarkChatReadRequest, response: ActionResponse },
  countMutedChats: {
    request: CountMutedChatsRequest,
    response: CountMutedChatsResponse,
  },
  getProfiles: { request: GetProfilesRequest, response: GetProfilesResponse },
  readMedia: { request: ReadMediaRequest, response: ReadMediaResponse },
  readMediaCacheSize: {
    request: ReadMediaCacheSizeRequest,
    response: ReadMediaCacheSizeResponse,
  },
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
  readSendCapability: {
    request: ReadSendCapabilityRequest,
    response: ReadSendCapabilityResponse,
  },
  readChatFeatures: {
    request: ReadChatFeaturesRequest,
    response: ReadChatFeaturesResponse,
  },
  readInviteLink: {
    request: ReadInviteLinkRequest,
    response: ReadInviteLinkResponse,
  },
  leaveChat: { request: LeaveChatRequest, response: ActionResponse },
  reactToMessage: {
    request: ReactToMessageRequest,
    response: ActionResponse,
  },
  readReactions: {
    request: ReadReactionsRequest,
    response: ReadReactionsResponse,
  },
  readMessageInfo: {
    request: ReadMessageInfoRequest,
    response: ReadMessageInfoResponse,
  },
  starMessage: { request: StarMessageRequest, response: ActionResponse },
  readStars: { request: ReadStarsRequest, response: ReadStarsResponse },
  readStarred: {
    request: ReadStarredRequest,
    response: ReadStarredResponse,
  },
  readGallery: { request: ReadGalleryRequest, response: ReadGalleryResponse },
  readMembers: { request: ReadMembersRequest, response: ReadMembersResponse },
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
  readSetupStatus: {
    request: ReadSetupStatusRequest,
    response: ReadSetupStatusResponse,
  },
  reportSetupFact: {
    request: ReportSetupFactRequest,
    response: ReadSetupStatusResponse,
  },
  readAccountStatus: {
    request: ReadAccountStatusRequest,
    response: ReadAccountStatusResponse,
  },
  readAccountProfile: {
    request: ReadAccountProfileRequest,
    response: ReadAccountProfileResponse,
  },
  readImportCoverage: {
    request: ReadImportCoverageRequest,
    response: ReadImportCoverageResponse,
  },
  readChatCoverage: {
    request: ReadChatCoverageRequest,
    response: ReadChatCoverageResponse,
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
} as const;
