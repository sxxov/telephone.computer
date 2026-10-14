import { CONTROL_RUNTIME_POLICY, HISTORY_POLICY } from "@server/api/limits";
import type { ControlDb } from "@server/common/control-db/client";
import type { SourceMessageEvent } from "@common/contracts/ws/job-stream";
import { EMBEDDING_DIMS } from "@server/common/llm/tasks";
import { tenantMigrations } from "@server/common/tenant-db/migrate";
import { fundHistoryChat, startHistoryRun } from "./history-fixture";
import { deviceOf } from "./history-source";
import type { makeJobFixture } from "./job-fixture";
import type { openTenantPool } from "./commit-scenario";
import {
  chatEvents,
  eventCounts,
  historyRuns,
  planWindows,
  syntheticChats,
  type ChatSpec,
  type SyntheticHistoryInput,
  type SyntheticWindow,
} from "./synthetic-history";

// The ingest load test's synthetic histories, planned as the device would,
// and the control and tenant rows a history import starts from: tenants
// with a registered device, chats assigned to a paid group, upload locks,
// and one history run per chat (P2-09).

type Jobs = Awaited<ReturnType<typeof makeJobFixture>>["jobs"];
type Pool = Awaited<ReturnType<typeof openTenantPool>>;
export type PlannedChat = {
  chat: ChatSpec;
  windows: SyntheticWindow[];
  /** The chat's history runs: at most MAX_HISTORY_RUN_WINDOWS windows each. */
  runs: readonly r<SyntheticWindow>[][];
  messages: number;
};
export type Plan = {
  chats: PlannedChat[];
  windows: number;
  /** Events the windows hold: messages, edits and deletes. */
  events: number;
  counts: ReturnType<typeof eventCounts>;
  /** Some long message texts, to show none reaches a database or a log. */
  samples: string[];
};

const SAMPLE_TEXTS = 40;

function addCounts(
  total: wr<ReturnType<typeof eventCounts>>,
  events: readonly r<SourceMessageEvent>[],
) {
  const counts = eventCounts(events);
  for (const key of Object.keys(counts) as (keyof typeof counts)[])
    total[key] += counts[key];
}

/** A live sample: this many windows in all, at most `windowsPerChat` (the oldest) from each chat. */
export type Sample = { windows: number; windowsPerChat: number };

// A sampled chat should fill its windows: about ten messages a window on average.
const SAMPLE_MESSAGES_PER_WINDOW = 10;

/** How much a chat widens the sample: a new language first, then a new kind, then a new tenant. */
function novelty(chat: r<ChatSpec>, picked: readonly r<ChatSpec>[]) {
  const has = (same: (other: r<ChatSpec>) => boolean) => picked.some(same);
  return (
    (has((other) => other.language === chat.language) ? 0 : 4) +
    (has((other) => other.kind === chat.kind) ? 0 : 2) +
    (has((other) => other.tenantId === chat.tenantId) ? 0 : 1)
  );
}

/** With a sample, chats in the order that covers the most languages, kinds and tenants first. */
function sampled(chats: readonly ChatSpec[], sample: r<Sample> | undefined) {
  if (sample === undefined) return chats;
  const candidates = chats.filter(
    (chat) =>
      chat.messages >= sample.windowsPerChat * SAMPLE_MESSAGES_PER_WINDOW,
  );
  const picked: ChatSpec[] = [];
  while (picked.length < candidates.length) {
    let best: ChatSpec | undefined;
    for (const chat of candidates)
      if (
        !picked.includes(chat) &&
        (best === undefined || novelty(chat, picked) > novelty(best, picked))
      )
        best = chat;
    picked.push(best!);
  }
  return picked;
}

/**
 * The histories' chats and windows as the device plans them. With `sample`,
 * only some chats, spread across tenants, kinds and languages, and the
 * oldest windows of each (the live sample's bound).
 */
export function planHistories(
  input: r<SyntheticHistoryInput>,
  sample?: r<Sample>,
): Plan {
  const plan: Plan = {
    chats: [],
    windows: 0,
    events: 0,
    counts: eventCounts([]),
    samples: [],
  };
  for (const chat of sampled(syntheticChats(input), sample)) {
    if (sample !== undefined && plan.windows >= sample.windows) break;
    const events = chatEvents(chat);
    const windows = planWindows(chat, events).slice(
      0,
      sample === undefined
        ? Number.POSITIVE_INFINITY
        : Math.min(sample.windowsPerChat, sample.windows - plan.windows),
    );
    const used = events.slice(0, windows.at(-1)?.end ?? 0);
    plan.chats.push({
      chat,
      windows,
      runs: historyRuns(windows),
      messages: used.filter((event) => event.kind === "message").length,
    });
    plan.windows += windows.length;
    plan.events += used.length;
    addCounts(plan.counts, used);
    for (const event of used)
      if (
        event.kind === "message" &&
        event.text.length >= 60 &&
        plan.samples.length < SAMPLE_TEXTS &&
        event.sequence % 7 === 0
      )
        plan.samples.push(event.text);
  }
  return plan;
}

async function seedTenant(control: ControlDb, pool: Pool, tenantId: string) {
  const latest = tenantMigrations(EMBEDDING_DIMS).at(-1)!.version;
  await pool.migrate(tenantId, latest, AbortSignal.timeout(120_000));
  await control.batch([
    control.db.insertInto("user").values({
      id: tenantId,
      name: "Synthetic owner",
      email: `${tenantId}@example.test`,
      emailVerified: 1,
      image: null,
      createdAt: "2026-10-13",
      updatedAt: "2026-10-13",
    }),
    control.db.insertInto("devices").values({
      id: deviceOf(tenantId),
      user_id: tenantId,
      installation_id: `installation-${tenantId}`,
      created_at: 1,
      revoked_at: null,
    }),
  ]);
}

/**
 * Tenant DBs at the latest schema, owners with their devices, chats in each
 * owner's paid group with the device holding their upload locks, then each
 * chat's runs started as `POST /v2/chats/{chatKey}/history-runs` does.
 * Every run must be admitted: a refused start is a cap the import hit.
 */
export async function seedHistories(
  fixture: Readonly<{ control: ControlDb; jobs: Jobs }>,
  pool: Pool,
  plan: r<Plan>,
) {
  const tenants = [...new Set(plan.chats.map((item) => item.chat.tenantId))];
  for (const tenantId of tenants)
    await seedTenant(fixture.control, pool, tenantId);
  await fixture.control.run(
    fixture.control.db.insertInto("chats").values(
      plan.chats.map((item, index) => ({
        id: `chat-${index}`,
        owner_tenant_id: item.chat.tenantId,
        chat_key: item.chat.chatKey,
        network: "whatsapp" as const,
        account_id: item.chat.chat.accountId,
        realm_id: null,
        conversation_id: item.chat.chat.conversationId,
      })),
    ),
  );
  const started: Record<string, number> = {};
  for (const item of plan.chats) {
    const { tenantId, chatKey } = item.chat;
    await fundHistoryChat(fixture.control, {
      tenantId,
      chatKey,
      deviceId: deviceOf(tenantId),
      groupId: `group-${tenantId}`,
      lockGeneration: 1,
    });
    for (const windows of item.runs) {
      const messages = windows.reduce(
        (sum, window) => sum + window.messageCount,
        0,
      );
      const result = await startHistoryRun(fixture.control, fixture.jobs, {
        tenantId,
        chatKey,
        deviceId: deviceOf(tenantId),
        windows: windows.map((window) => ({
          fromSeq: window.fromSeq,
          throughSeq: window.throughSeq,
          messageCount: window.messageCount,
          digest: window.digest,
        })),
        now: Date.now(),
        discovered: messages,
        fetched: messages,
        liveQueueReserve: Math.ceil(
          CONTROL_RUNTIME_POLICY.maxQueuedJobs * HISTORY_POLICY.liveQueueShare,
        ),
      });
      started[result.kind] = (started[result.kind] ?? 0) + 1;
    }
  }
  return started;
}
