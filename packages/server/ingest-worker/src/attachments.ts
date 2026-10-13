import { MAX_FRAME_BYTES } from "@common/contracts/limits";
import type { AttachmentBegin } from "@common/contracts/ws/job-stream";
import { createHash, randomUUID, type Hash } from "node:crypto";
import { closeSync, openSync, rmSync, writeSync } from "node:fs";
import { join } from "node:path";

/** An attachment the worker kept: its bytes are in one scratch file, nowhere else. */
export type StoredAttachment = {
  readonly mime: string;
  readonly bytes: number;
  readonly path: string;
};
/**
 * Where a job keeps attachments, and which it keeps: `maxBytes` is the most
 * bytes of a media type the worker can use, 0 for a type it has no model for.
 */
export type AttachmentPolicy = {
  readonly scratchDir: string;
  readonly maxBytes: (mime: string) => number;
};
type Rejection = {
  kind: "rejected";
  code: "invalid_frame" | "invalid_window";
};
type Kept = {
  kind: "kept";
  begin: r<AttachmentBegin>;
  path: string;
  fd: number;
  hash: Hash;
  received: number;
};
type Skipped = { kind: "skipped"; declared: number; received: number };

const invalidFrame: Rejection = { kind: "rejected", code: "invalid_frame" };
const invalidWindow: Rejection = { kind: "rejected", code: "invalid_window" };

/**
 * One window's attachments as they stream: `attachment_begin`, binary
 * chunks, `attachment_end`, one attachment at a time and at most one per
 * message event. A kept attachment is written to its own scratch file as it
 * arrives and must match its declared size and digest; a skipped one's
 * chunks are dropped, so an attachment is used whole or not at all.
 */
class AttachmentIntake {
  readonly #policy: r<AttachmentPolicy> | undefined;
  readonly #named = new Set<string>();
  readonly #stored = new Map<string, StoredAttachment>();
  #open: Kept | Skipped | undefined;

  constructor(policy: r<AttachmentPolicy> | undefined) {
    this.#policy = policy;
  }

  get open(): boolean {
    return this.#open !== undefined;
  }

  /** The window's kept attachments by event id. */
  stored(): ReadonlyMap<string, StoredAttachment> {
    return new Map(this.#stored);
  }

  /** Opens an attachment; `room` is what is left of the window's buffer. */
  begin(
    frame: r<AttachmentBegin>,
    room: number,
  ): { kind: "kept" | "skipped" } | Rejection {
    if (this.#open !== undefined) return invalidFrame;
    if (this.#named.has(frame.eventId)) return invalidWindow;
    this.#named.add(frame.eventId);
    const policy = this.#policy;
    if (
      policy === undefined ||
      frame.bytes > Math.min(room, policy.maxBytes(frame.mime))
    ) {
      this.#open = { kind: "skipped", declared: frame.bytes, received: 0 };
      return { kind: "skipped" };
    }
    const path = join(policy.scratchDir, `attachment-${randomUUID()}`);
    this.#open = {
      kind: "kept",
      begin: frame,
      path,
      fd: openSync(path, "wx", 0o600),
      hash: createHash("sha256"),
      received: 0,
    };
    return { kind: "kept" };
  }

  /** One binary frame of the open attachment. */
  chunk(bytes: r<Uint8Array>): { kind: "ok" } | Rejection {
    const open = this.#open;
    if (
      open === undefined ||
      bytes.byteLength === 0 ||
      bytes.byteLength > MAX_FRAME_BYTES
    )
      return invalidFrame;
    const declared = open.kind === "kept" ? open.begin.bytes : open.declared;
    open.received += bytes.byteLength;
    if (open.received > declared) return invalidFrame;
    if (open.kind === "skipped") return { kind: "ok" };
    // Hashing and writing only read the chunk; asserting avoids copying up to 1 MiB.
    const chunk = bytes as wr.unsafe<typeof bytes>;
    open.hash.update(chunk);
    for (let written = 0; written < chunk.byteLength;)
      written += writeSync(open.fd, chunk, written);
    return { kind: "ok" };
  }

  /** Closes the open attachment; a kept one must be whole and match its digest. */
  end(): { kind: "ok" } | Rejection {
    const open = this.#open;
    if (open === undefined) return invalidFrame;
    this.#open = undefined;
    if (open.kind === "skipped") return { kind: "ok" };
    closeSync(open.fd);
    const { begin } = open;
    if (
      open.received !== begin.bytes ||
      open.hash.digest("hex") !== begin.digest
    ) {
      rmSync(open.path, { force: true });
      return invalidWindow;
    }
    this.#stored.set(begin.eventId, {
      mime: begin.mime,
      bytes: begin.bytes,
      path: open.path,
    });
    return { kind: "ok" };
  }

  /** Deletes every file this window wrote; nothing is kept afterwards. */
  clear(): void {
    const open = this.#open;
    this.#open = undefined;
    if (open?.kind === "kept") {
      closeSync(open.fd);
      rmSync(open.path, { force: true });
    }
    for (const attachment of this.#stored.values())
      rmSync(attachment.path, { force: true });
    this.#stored.clear();
  }
}

export function createAttachmentIntake(
  policy: r<AttachmentPolicy> | undefined,
) {
  return new AttachmentIntake(policy);
}
