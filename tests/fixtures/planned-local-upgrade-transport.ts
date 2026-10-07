export const MAX_LIFECYCLE_FRAME_BYTES = 65_536;

function appendBytes(previous: r<Uint8Array>, next: r<Uint8Array>): Uint8Array {
  const combined = new Uint8Array(previous.byteLength + next.byteLength);
  combined.set(previous);
  combined.set(next, previous.byteLength);
  return combined;
}

export class JsonLineFrameDecoder {
  private partialFrame: Uint8Array = new Uint8Array(0);
  private finished = false;

  push(chunk: r<Uint8Array>, accept: r<(frame: string) => void>): void {
    if (this.finished) throw new Error("Lifecycle frame decoder is finished");
    let segmentStart = 0;
    for (let index = 0; index < chunk.byteLength; index += 1) {
      if (chunk[index] !== 0x0a) {
        if (
          this.partialFrame.byteLength + index - segmentStart + 1 >
          MAX_LIFECYCLE_FRAME_BYTES
        )
          throw new Error("Lifecycle frame exceeds the byte limit");
        continue;
      }
      const segment = chunk.subarray(segmentStart, index);
      if (
        this.partialFrame.byteLength + segment.byteLength >
        MAX_LIFECYCLE_FRAME_BYTES
      )
        throw new Error("Lifecycle frame exceeds the byte limit");
      const bytes =
        this.partialFrame.byteLength === 0
          ? segment
          : appendBytes(this.partialFrame, segment);
      let frame: string;
      try {
        frame = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      } catch {
        throw new Error("Lifecycle frame is not valid UTF-8");
      }
      accept(frame);
      this.partialFrame = new Uint8Array(0);
      segmentStart = index + 1;
    }
    const remainder = chunk.subarray(segmentStart);
    if (
      this.partialFrame.byteLength + remainder.byteLength >
      MAX_LIFECYCLE_FRAME_BYTES
    )
      throw new Error("Lifecycle frame exceeds the byte limit");
    if (remainder.byteLength > 0)
      this.partialFrame = appendBytes(this.partialFrame, remainder);
  }

  finish(): void {
    this.finished = true;
    if (this.partialFrame.byteLength > 0)
      throw new Error("Lifecycle stream ended with a partial frame");
  }
}

export function encodeJsonLineFrame(value: unknown): Uint8Array {
  let encoded: string | undefined;
  try {
    encoded = JSON.stringify(value);
  } catch {
    throw new Error("Lifecycle frame could not be encoded");
  }
  if (encoded === undefined)
    throw new Error("Lifecycle frame could not be encoded");
  const body = new TextEncoder().encode(encoded);
  if (body.byteLength > MAX_LIFECYCLE_FRAME_BYTES)
    throw new Error("Lifecycle frame exceeds the byte limit");
  const frame = new Uint8Array(body.byteLength + 1);
  frame.set(body);
  frame[body.byteLength] = 0x0a;
  return frame;
}

export async function writeJsonLineFrame(
  writer: r<WritableStreamDefaultWriter<Uint8Array>>,
  value: unknown,
): Promise<void> {
  const frame = encodeJsonLineFrame(value);
  await writer.ready;
  await writer.write(frame);
}

export interface CorrelatedReply {
  kind: string;
  requestId: string;
}

interface PendingFrame<TReply extends CorrelatedReply> {
  resolve: (reply: r<TReply>) => void;
  reject: (reason: re<Error>) => void;
  kind: string;
}

type ReadonlyResolver<T> = (value: r<T | PromiseLike<r<T>>>) => void;

export class CorrelatedReplyLedger<TReply extends CorrelatedReply> {
  private readonly pending = new Map<string, PendingFrame<TReply>>();
  private failure: Error | null = null;

  get pendingCount(): number {
    return this.pending.size;
  }

  get failed(): boolean {
    return this.failure !== null;
  }

  register(requestId: r<string>, kind: r<string>): Promise<r<TReply>> {
    if (!/^[0-9a-f]{32}$/u.test(requestId))
      throw new Error("Lifecycle request ID is invalid");
    if (this.failure !== null) return Promise.reject(this.failure);
    if (this.pending.size !== 0)
      throw new Error("Lifecycle child command is already pending");
    if (this.pending.has(requestId))
      return Promise.reject(new Error("Lifecycle request ID is duplicated"));
    return new Promise<r<TReply>>(
      (
        resolve: r<ReadonlyResolver<TReply>>,
        reject: r<(reason?: unknown) => void>,
      ) => {
        this.pending.set(requestId, {
          resolve: (reply: r<TReply>) => resolve(reply),
          reject: (reason: re<Error>) => reject(reason),
          kind,
        });
      },
    );
  }

  accept(reply: r<TReply>): void {
    if (this.failure !== null) return;
    if (!/^[0-9a-f]{32}$/u.test(reply.requestId)) {
      this.fail(new Error("Lifecycle reply request ID is invalid"));
      return;
    }
    const pending = this.pending.get(reply.requestId);
    if (pending === undefined) {
      this.fail(new Error("Lifecycle reply request ID is unknown"));
      return;
    }
    if (pending.kind !== reply.kind) {
      this.fail(new Error("Lifecycle reply kind does not match its request"));
      return;
    }
    this.pending.delete(reply.requestId);
    pending.resolve(reply);
  }

  fail(error: r<Error>): void {
    if (this.failure !== null) return;
    this.failure = error;
    for (const pending of this.pending.values()) pending.reject(error);
    this.pending.clear();
  }
}
