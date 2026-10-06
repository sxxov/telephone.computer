import { sourceParentKey, sourcePartKey } from "@telephone/contracts/source";
import type { LocalConnectorEvent } from "@telephone/contracts/connector";

export type MessageEvent = Extract<LocalConnectorEvent, { kind: "message" }>;

export type ExplicitReplyGroups = {
  byTarget: Map<string, MessageEvent[]>;
  matchedSequences: Set<string>;
  unresolvedSequences: Set<string>;
};

export function groupExplicitReplies(
  events: r<readonly LocalConnectorEvent[]>,
): ExplicitReplyGroups {
  const targets = new Map<string, MessageEvent[]>();
  const parents = new Map<string, MessageEvent[]>();
  for (const event of events) {
    if (event.kind !== "message") continue;
    const key = sourcePartKey(event.source);
    const observations = targets.get(key);
    if (observations === undefined) targets.set(key, [event]);
    else observations.push(event);
    if (event.source.chat.network === "whatsapp") {
      const parent = sourceParentKey(event.source);
      const parts = parents.get(parent);
      if (parts === undefined) parents.set(parent, [event]);
      else parts.push(event);
    }
  }

  const byTarget = new Map<string, MessageEvent[]>();
  const matchedSequences = new Set<string>();
  const unresolvedSequences = new Set<string>();

  for (const event of events) {
    if (event.kind !== "message" || event.replyTo === undefined) continue;

    const sourceKey = sourcePartKey(event.source);
    const observations =
      event.replyTo.chat.network === "whatsapp" &&
      event.replyTo.partId === undefined
        ? parents.get(sourceParentKey(event.replyTo))
        : targets.get(sourcePartKey(event.replyTo));
    const target = observations?.[0];
    if (
      target === undefined ||
      observations === undefined ||
      observations.length !== 1
    ) {
      unresolvedSequences.add(event.sequence);
      continue;
    }
    const targetKey = sourcePartKey(target.source);
    if (targetKey === sourceKey) {
      unresolvedSequences.add(event.sequence);
      continue;
    }

    const replies = byTarget.get(targetKey);
    if (replies === undefined) byTarget.set(targetKey, [event]);
    else replies.push(event);
    matchedSequences.add(event.sequence);
  }

  return { byTarget, matchedSequences, unresolvedSequences };
}
