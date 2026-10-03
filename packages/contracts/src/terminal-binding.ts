import { type } from "arktype";
import { IngestScope } from "./control.js";
import { StageDeclaration, PersistedReceivedSource } from "./ingest.js";
import { LocalRecentSequence } from "./connector.js";
import { LookupIngestTerminal } from "./observed-work.js";
import {
  OpaqueId,
  SafeNonnegativeRevision,
  SourceMessageRef,
} from "./source.js";

export const TERMINAL_LOOKUP_DOMAIN = "telephone.terminal-lookup.lp1";
export const TERMINAL_BINDING_DOMAIN = "telephone.terminal-binding.lp1";
export const TERMINAL_MEMBERS_DOMAIN = "telephone.terminal-members.lp1";
const MAX_TERMINAL_BYTES = 256 * 1024;
const MAX_TERMINAL_FIELDS = 1401;

// This framing applies only to the three versioned native terminal bindings.
export function encodeTerminalFields(
  domain: string,
  fields: r<readonly string[]>,
): Uint8Array {
  if (
    ![
      TERMINAL_LOOKUP_DOMAIN,
      TERMINAL_BINDING_DOMAIN,
      TERMINAL_MEMBERS_DOMAIN,
    ].includes(domain) ||
    fields.length === 0 ||
    fields.length > MAX_TERMINAL_FIELDS
  )
    throw new Error("Invalid terminal framing");
  const encoder = new TextEncoder();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let length = domain.length + 1 + 4;
  for (const field of fields) {
    if (field.length > 4096 || field.includes("\0"))
      throw new Error("Invalid terminal field");
    const encoded = encoder.encode(field);
    if (encoded.length > 4096 || decoder.decode(encoded) !== field)
      throw new Error("Invalid terminal UTF-8");
    length += 4 + encoded.length;
    if (length > MAX_TERMINAL_BYTES)
      throw new Error("Terminal binding exceeds budget");
  }
  const output = new Uint8Array(length);
  output.set(encoder.encode(domain));
  const view = new DataView(output.buffer);
  let offset = domain.length + 1;
  view.setUint32(offset, fields.length, false);
  offset += 4;
  for (const field of fields) {
    const encoded = encoder.encode(field);
    view.setUint32(offset, encoded.length, false);
    offset += 4;
    output.set(encoded, offset);
    offset += encoded.length;
  }
  return output;
}

function terminalInteger(value: number): string {
  SafeNonnegativeRevision.assert(value);
  if (Object.is(value, -0)) throw new Error("Invalid terminal integer");
  return String(value);
}

export function terminalLookupBytes(
  proposed: r<LookupIngestTerminal>,
): Uint8Array {
  const input = LookupIngestTerminal.assert(proposed);
  return encodeTerminalFields(TERMINAL_LOOKUP_DOMAIN, [
    input.registrationId,
    input.sourceLinkId,
    input.ownerConnectionId,
    input.localConnectionId,
    input.connectionGeneration,
    input.linkEpoch,
    input.batchId,
    input.windowId,
    input.windowIdentityDigest,
    input.bodySha256,
  ]);
}

export const TerminalUploadBinding = type({
  "+": "reject",
  scope: IngestScope,
  reservationId: OpaqueId,
  workerFence: type("number.integer > 0").atMost(Number.MAX_SAFE_INTEGER),
  declaration: StageDeclaration.omit("version", "kind", "operationId"),
});
export type TerminalUploadBinding = typeof TerminalUploadBinding.infer;

export function terminalBindingBytes(
  proposed: r<TerminalUploadBinding>,
): Uint8Array {
  const {
    scope,
    declaration: batch,
    reservationId,
    workerFence,
  } = TerminalUploadBinding.assert(proposed);
  return encodeTerminalFields(TERMINAL_BINDING_DOMAIN, [
    scope.actorId,
    scope.sessionId,
    scope.registrationId,
    scope.sourceLinkId,
    scope.ownerConnectionId,
    scope.connectionId,
    scope.connectionGeneration,
    scope.linkEpoch,
    scope.groupId,
    scope.chat.network,
    scope.chat.accountId,
    scope.chat.realmId === undefined ? "0" : "1",
    scope.chat.realmId ?? "",
    scope.chat.conversationId,
    terminalInteger(scope.accessRevision),
    terminalInteger(scope.ruleRevision),
    scope.assignmentId,
    terminalInteger(scope.assignmentEpoch),
    batch.scopeId,
    batch.batchId,
    batch.windowId,
    batch.windowAfter,
    batch.windowThrough,
    batch.windowIdentityDigest,
    batch.subsetAfter,
    batch.subsetThrough,
    terminalInteger(batch.encoderVersion),
    batch.bodySha256,
    terminalInteger(batch.bodyBytes),
    terminalInteger(batch.observationCount),
    reservationId,
    terminalInteger(workerFence),
    batch.leaseId,
    terminalInteger(batch.leaseGeneration),
  ]);
}

export interface TerminalNativeMember {
  sequence: string;
  kind: "message";
  eventId: string;
  source: SourceMessageRef;
}

export function terminalReceivedMember(
  proposed: r<{
    sequence: string;
    kind: string;
    event_id: string;
    source_payload: string;
  }>,
): TerminalNativeMember {
  if (
    proposed.kind !== "message" ||
    new TextEncoder().encode(proposed.source_payload).byteLength > 4096
  )
    throw new Error("Invalid terminal received member");
  const source = PersistedReceivedSource.assert(
    JSON.parse(proposed.source_payload),
  );
  return {
    sequence: LocalRecentSequence.assert(proposed.sequence),
    kind: "message",
    eventId: OpaqueId.assert(proposed.event_id),
    source: SourceMessageRef.assert({
      chat: {
        network: source[0],
        accountId: source[1],
        ...(source[2] === null ? {} : { realmId: source[2] }),
        conversationId: source[3],
      },
      messageId: source[4],
      ...(source[5][0] === 0 ? {} : { partId: source[5][1] }),
      ...(source[6][0] === 0 ? {} : { revisionId: source[6][1] }),
    }),
  };
}

export function terminalMemberBytes(
  members: r<readonly TerminalNativeMember[]>,
): Uint8Array {
  if (members.length < 1 || members.length > 100)
    throw new Error("Invalid terminal member count");
  const fields = [String(members.length)];
  const events = new Set<string>();
  let previous = 0n;
  for (const [ordinal, member] of members.entries()) {
    const sequence = LocalRecentSequence.assert(member.sequence);
    const eventId = OpaqueId.assert(member.eventId);
    const source = SourceMessageRef.assert(member.source);
    if (
      member.kind !== "message" ||
      BigInt(sequence) <= previous ||
      events.has(eventId)
    )
      throw new Error("Invalid terminal member order");
    previous = BigInt(sequence);
    events.add(eventId);
    fields.push(
      String(ordinal),
      sequence,
      member.kind,
      eventId,
      source.chat.network,
      source.chat.accountId,
      source.chat.realmId === undefined ? "0" : "1",
      source.chat.realmId ?? "",
      source.chat.conversationId,
      source.messageId,
      source.partId === undefined ? "0" : "1",
      source.partId ?? "",
      source.revisionId === undefined ? "0" : "1",
      source.revisionId ?? "",
    );
  }
  return encodeTerminalFields(TERMINAL_MEMBERS_DOMAIN, fields);
}
