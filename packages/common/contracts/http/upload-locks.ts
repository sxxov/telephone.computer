import { type } from "arktype";
import { ChatKey } from "../primitives";
import { SafeNonnegativeRevision } from "../source";
import { Unauthenticated } from "./errors";

const Generation = SafeNonnegativeRevision.atLeast(1);

export const UploadLockParams = type({ "+": "reject", chatKey: ChatKey });
export const AcquireUploadLock = type({ "+": "reject" });
export const ChangeUploadLock = type({
  "+": "reject",
  generation: Generation,
});
export type ChangeUploadLock = typeof ChangeUploadLock.infer;

export const AcquireUploadLockResult = type({
  "+": "reject",
  kind: "'granted'",
  generation: Generation,
  expiresAt: SafeNonnegativeRevision,
})
  .or({
    "+": "reject",
    kind: "'chat_upload_locked'",
    expiresAt: SafeNonnegativeRevision,
  })
  .or({
    "+": "reject",
    kind: "'not_entitled'",
  })
  .or({
    "+": "reject",
    kind: "'unknown_chat'",
  })
  .or({
    "+": "reject",
    kind: "'device_registration_required'",
  })
  .or(Unauthenticated);
export type AcquireUploadLockResult = typeof AcquireUploadLockResult.infer;

export const RenewUploadLockResult = type({
  "+": "reject",
  kind: "'ok'",
  expiresAt: SafeNonnegativeRevision,
})
  .or({
    "+": "reject",
    kind: "'lost'",
  })
  .or({
    "+": "reject",
    kind: "'not_entitled'",
  })
  .or({
    "+": "reject",
    kind: "'unknown_chat'",
  })
  .or({
    "+": "reject",
    kind: "'device_registration_required'",
  })
  .or(Unauthenticated);
export type RenewUploadLockResult = typeof RenewUploadLockResult.infer;

export const ReleaseUploadLockResult = type({
  "+": "reject",
  kind: "'ok'",
})
  .or({
    "+": "reject",
    kind: "'lost'",
  })
  .or({
    "+": "reject",
    kind: "'device_registration_required'",
  })
  .or(Unauthenticated);
export type ReleaseUploadLockResult = typeof ReleaseUploadLockResult.infer;

export const InvalidUploadLockRequest = type({
  "+": "reject",
  kind: "'invalid_request'",
});
export type InvalidUploadLockRequest = typeof InvalidUploadLockRequest.infer;
