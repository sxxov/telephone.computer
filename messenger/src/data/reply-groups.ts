import { sourcePartKey } from "@telephone/contracts/source";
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
  for (const event of events) {
    if (event.kind !== "message") continue;
    const key = sourcePartKey(event.source);
    const observations = targets.get(key);
    if (observations === undefined) targets.set(key, [event]);
    else observations.push(event);
  }

  const byTarget = new Map<string, MessageEvent[]>();
  const matchedSequences = new Set<string>();
  const unresolvedSequences = new Set<string>();

  for (const event of events) {
    if (event.kind !== "message" || event.replyTo === undefined) continue;

    const targetKey = sourcePartKey(event.replyTo);
    const sourceKey = sourcePartKey(event.source);
    const observations = targets.get(targetKey);
    if (
      targetKey === sourceKey ||
      observations === undefined ||
      observations.length !== 1
    ) {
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
