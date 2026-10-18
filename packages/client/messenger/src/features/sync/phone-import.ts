import type { SetupCount } from "@common/contracts/native/setup";
import type { SourceNetwork } from "@common/contracts/source";
import { NETWORKS } from "../../ui/networks";
import { countWord, groupedCount } from "./count-text";
import { findFact, type SetupFact, type SetupStatus } from "./setup-status";

// The import of each linked chat app onto the phone (FTUE08, C131), from the
// `history_received` fact of that app's connection in the setup checklist: the
// messenger core's own counts and phase. It never waits on a Space or the
// server, and past the fact's budget it says why and what to do (data, for the
// screen to draw). What the server has read of the history for memories is the
// memory progress (memory-progress.ts).

type PhoneImportPhase =
  "waiting_for_phone" | "receiving" | "creating_chats" | "done";

/** Why an import is stuck and the fix the person can take. */
type PhoneImportStuck = {
  /** The fact's reason code, or null. */
  code: string | null;
  reason: string;
  fix: string;
};

/** One linked app's import. */
export type PhoneImport = {
  network: SourceNetwork;
  /** "WhatsApp". */
  name: string;
  phase: PhoneImportPhase;
  done: boolean;
  /** Conversations the app has sent to this phone. */
  conversations: number;
  /** Chats created from them, ready in the chat list. */
  chats: number;
  /** Messages loaded into those chats. */
  messages: number;
  /** Chats ready of conversations received; null while that is not known (nothing received yet). */
  fraction: number | null;
  /** "Waiting for your phone", "Receiving chats", "Creating chats", "Imported". */
  phaseLabel: string;
  /** "4,300 messages", "120/312 chats" (ready of received, C137); empty before anything arrives. */
  counts: readonly string[];
  /** Set past the fact's budget, and at once when only the person can fix it. */
  stuck: PhoneImportStuck | null;
  /** The progress view's accessibility label. */
  label: string;
};

export type PhoneImports = {
  /** False until the checklists were read once (`useSetupStatus`); `apps` is empty until then. */
  ready: boolean;
  /** Each linked chat app, in the checklist's connection order. */
  apps: readonly PhoneImport[];
  /** Every linked app is done (and at least one is linked). */
  done: boolean;
  /** Some app is stuck. */
  stuck: boolean;
  /** The screen's copy (ui.md §3.11). */
  title: string;
  subtitle: string;
  primaryLabel: string;
  footnote: string;
};

type Connection = SetupStatus["connections"][number];

const PHASES: ReadonlySet<string> = new Set([
  "waiting_for_phone",
  "receiving",
  "creating_chats",
]);

const COPY = {
  title: "Importing Chats",
  doneTitle: "History Imported",
  subtitle: "Newest chats first. You can start using the app while this runs.",
  doneSubtitle:
    "Everything we found is imported. New messages arrive as they come.",
  primaryLabel: "Continue",
  donePrimaryLabel: "Done",
  footnote:
    "Your chats are read on this phone. Memories appear as they are found.",
} as const;

function countOf(fact: r<SetupFact> | undefined, name: string): number {
  return (
    fact?.counts.find((count: r<SetupCount>) => count.name === name)?.value ?? 0
  );
}

function phaseOf(fact: r<SetupFact> | undefined): PhoneImportPhase {
  if (fact?.state === "done") return "done";
  // A fact that names no phase (a failure, a missing fact) has not got going as far as we can tell.
  return fact !== undefined && fact.code !== null && PHASES.has(fact.code)
    ? (fact.code as PhoneImportPhase)
    : "waiting_for_phone";
}

function phaseLabel(network: SourceNetwork, phase: PhoneImportPhase): string {
  switch (phase) {
    case "waiting_for_phone":
      return network === "whatsapp"
        ? "Waiting for your phone"
        : `Waiting for ${NETWORKS[network].label}`;
    case "receiving":
      return "Receiving chats";
    case "creating_chats":
      return "Creating chats";
    case "done":
      return "Imported";
  }
}

/** What to do about a stuck import: WhatsApp sends its history from the phone, so the phone must stay connected. */
function fixOf(network: SourceNetwork): string {
  return network === "whatsapp"
    ? "Keep WhatsApp open on your phone and connected"
    : "Keep this app open and your phone online";
}

function reasonOf(
  network: SourceNetwork,
  phase: PhoneImportPhase,
  failing: boolean,
): string {
  if (failing) return "Importing hit a problem";
  if (phase === "creating_chats")
    return "Your chats are taking too long to set up";
  if (phase === "receiving") return "Your chats have stopped arriving";
  return network === "whatsapp"
    ? "Your phone has not sent your chats yet"
    : `${NETWORKS[network].label} has not sent your chats yet`;
}

function stuckOf(
  network: SourceNetwork,
  fact: r<SetupFact> | undefined,
  phase: PhoneImportPhase,
): PhoneImportStuck | null {
  if (fact === undefined || fact.state === "done") return null;
  const code = fact.code;
  const name = NETWORKS[network].label;
  // Only the person can fix this one, so it shows at once, not past a budget.
  if (fact.state === "needs_user")
    return {
      code,
      reason: `${name} is not connected`,
      fix: `Link ${name} again`,
    };
  if (!fact.stuck) return null;
  return {
    code,
    reason: reasonOf(network, phase, fact.state === "failing"),
    fix: fixOf(network),
  };
}

/**
 * What has arrived, as the owner asked for it ("n/n messages · n/n chats",
 * C137): the messages loaded, and the chats ready of the conversations the app
 * sent. The source says how many conversations it sent but not how many
 * messages, so the messages have no total; nor do the chats while more are
 * ready than were counted as sent (a source that keeps no history tables).
 */
function countsOf(
  conversations: number,
  chats: number,
  messages: number,
): string[] {
  if (conversations + chats + messages === 0) return [];
  const ready =
    conversations > 0 && chats <= conversations
      ? `${groupedCount(chats)}/${countWord(conversations, "chat", "chats")}`
      : countWord(chats, "chat", "chats");
  return [countWord(messages, "message", "messages"), ready];
}

/** One linked app's import from its connection's `history_received` fact (undefined: the service has not said yet). */
function phoneImport(
  network: SourceNetwork,
  fact: r<SetupFact> | undefined,
): PhoneImport {
  const name = NETWORKS[network].label;
  const phase = phaseOf(fact);
  const conversations = countOf(fact, "conversations");
  const chats = countOf(fact, "chats");
  const messages = countOf(fact, "messages");
  const label = phaseLabel(network, phase);
  return {
    network,
    name,
    phase,
    done: phase === "done",
    conversations,
    chats,
    messages,
    fraction:
      phase === "done"
        ? 1
        : conversations === 0
          ? null
          : Math.min(1, chats / conversations),
    phaseLabel: label,
    counts: countsOf(conversations, chats, messages),
    stuck: stuckOf(network, fact, phase),
    label: `${name} import: ${label}`,
  };
}

/**
 * The first run's import onto the phone, per linked app (one whose connection
 * has `chat_app_linked` done), from `useSetupStatus()`.
 */
export function phoneImports(status: r<SetupStatus>): PhoneImports {
  const apps = status.connections
    .filter(
      (each: r<Connection>) =>
        findFact(each.facts, "chat_app_linked")?.state === "done",
    )
    .map((each: r<Connection>) =>
      phoneImport(
        each.connection.network,
        findFact(each.facts, "history_received"),
      ),
    );
  const done = apps.length > 0 && apps.every((app: r<PhoneImport>) => app.done);
  return {
    ready: status.ready,
    apps,
    done,
    stuck: apps.some((app: r<PhoneImport>) => app.stuck !== null),
    title: done ? COPY.doneTitle : COPY.title,
    subtitle: done ? COPY.doneSubtitle : COPY.subtitle,
    primaryLabel: done ? COPY.donePrimaryLabel : COPY.primaryLabel,
    footnote: COPY.footnote,
  };
}
