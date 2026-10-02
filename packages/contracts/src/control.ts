import { type } from "arktype";

import {
  CanonicalChatRef,
  LocalSourceInstanceId,
  OpaqueId,
  SafeNonnegativeRevision,
  SourceNetwork,
} from "./source.js";

const GroupName = type("string > 0").atMostLength(120).matching(/\S/);
const SelectionRevision = type("number.integer >= 0");

export const RegisterIngestDevice = type({
  "+": "reject",
  installationId: OpaqueId,
  "registrationId?": OpaqueId,
});

export type RegisterIngestDevice = typeof RegisterIngestDevice.infer;

export const RegisterIngestDeviceResult = type({
  "+": "reject",
  kind: "'registered'",
  registrationId: OpaqueId,
}).or({ "+": "reject", kind: "'registration_conflict'" });

export type RegisterIngestDeviceResult =
  typeof RegisterIngestDeviceResult.infer;

export const RegisterIngestSourceLink = type({
  "+": "reject",
  registrationId: OpaqueId,
  localConnectionId: LocalSourceInstanceId,
  linkEpoch: LocalSourceInstanceId,
  groupId: OpaqueId,
  chat: CanonicalChatRef,
  expectedAccessRevision: SafeNonnegativeRevision,
  expectedRuleRevision: SafeNonnegativeRevision,
});

export type RegisterIngestSourceLink = typeof RegisterIngestSourceLink.infer;

export const RegisterIngestSourceLinkResult = type({
  "+": "reject",
  kind: "'registered'",
  ownerId: OpaqueId,
  groupId: OpaqueId,
  chat: CanonicalChatRef,
  registrationId: OpaqueId,
  sourceLinkId: OpaqueId,
  ownerConnectionId: OpaqueId,
  localConnectionId: LocalSourceInstanceId,
  linkEpoch: LocalSourceInstanceId,
  accessRevision: SafeNonnegativeRevision,
  ruleRevision: SafeNonnegativeRevision,
  selectionMode: "'all' | 'explicit'",
  assignmentId: OpaqueId,
  assignmentEpoch: SafeNonnegativeRevision,
}).or({
  "+": "reject",
  kind: "'not_authorized' | 'access_changed' | 'source_link_conflict'",
});

export type RegisterIngestSourceLinkResult =
  typeof RegisterIngestSourceLinkResult.infer;

export const CreatePaidGroup = type({
  "+": "reject",
  operationId: OpaqueId,
  name: GroupName,
});

export type CreatePaidGroup = typeof CreatePaidGroup.infer;

export const CreatePaidGroupResult = type({
  "+": "reject",
  kind: "'created' | 'existing'",
  groupId: OpaqueId,
  status: "'provisioning' | 'active' | 'paused' | 'expired'",
  tenantOperationId: OpaqueId,
}).or({
  "+": "reject",
  kind: "'operation_conflict' | 'entitlement_required'",
});

export type CreatePaidGroupResult = typeof CreatePaidGroupResult.infer;

export const ControlWriteError = type({
  "+": "reject",
  error: "'unauthorized' | 'invalid_body'",
});

export const ChangeChatSelection = type({
  "+": "reject",
  operationId: OpaqueId,
  expectedRevision: SelectionRevision,
  "mode?": "'all' | 'explicit'",
  "add?": CanonicalChatRef.array().atMostLength(100),
  "remove?": CanonicalChatRef.array().atMostLength(100),
});

export type ChangeChatSelection = typeof ChangeChatSelection.infer;

export const RegisterChatBindings = type({
  "+": "reject",
  chats: CanonicalChatRef.array().atMostLength(100),
});

export type RegisterChatBindings = typeof RegisterChatBindings.infer;

export const RegisterChatBindingsResult = type({
  "+": "reject",
  kind: "'registered' | 'entitlement_required'",
});

export type RegisterChatBindingsResult =
  typeof RegisterChatBindingsResult.infer;

export const ChatSelectionPage = type({
  "+": "reject",
  mode: "'all' | 'explicit'",
  revision: SelectionRevision,
  access_revision: SelectionRevision,
  items: type({
    "+": "reject",
    chat_key: type("string > 0").atMostLength(8_192),
    active: "0 | 1",
    network: SourceNetwork,
    account_id: OpaqueId,
    realm_id: OpaqueId.or("null"),
    conversation_id: OpaqueId,
  })
    .array()
    .atMostLength(100),
  next: OpaqueId.or("null"),
});

export type ChatSelectionPage = typeof ChatSelectionPage.infer;

export const ChatSelectionReadError = type({
  "+": "reject",
  error:
    "'unauthorized' | 'invalid_group' | 'invalid_page' | 'forbidden' | 'access_changed'",
});

export type ChatSelectionReadError = typeof ChatSelectionReadError.infer;

export const ChangeChatSelectionResult = type({
  "+": "reject",
  kind: "'changed' | 'existing'",
  revision: SelectionRevision,
}).or({
  "+": "reject",
  kind: "'not_authorized' | 'operation_conflict' | 'revision_conflict' | 'unknown_chat' | 'invalid_selection'",
});

export type ChangeChatSelectionResult = typeof ChangeChatSelectionResult.infer;

export const ControlMe = type({
  "+": "reject",
  id: OpaqueId,
  name: type("string").atMostLength(1024),
  email: type("string").atMostLength(320),
});

export type ControlMe = typeof ControlMe.infer;

export const PaidGroupPage = type({
  "+": "reject",
  items: type({
    "+": "reject",
    id: OpaqueId,
    name: GroupName,
    status: "'provisioning' | 'active' | 'paused' | 'expired'",
    role: "'owner' | 'admin' | 'member'",
    access_revision: SelectionRevision,
  })
    .array()
    .atMostLength(100),
  next: OpaqueId.or("null"),
});

export type PaidGroupPage = typeof PaidGroupPage.infer;

export const ControlReadError = type({
  "+": "reject",
  error: "'unauthorized' | 'invalid_page'",
});

export type ControlReadError = typeof ControlReadError.infer;
