import { mock } from "bun:test";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { SetupFact } from "@common/contracts/native/setup";
import type { SourceNetwork } from "@common/contracts/source";
import { phoneImports } from "../../../packages/client/messenger/src/features/sync/phone-import";
import { setupStatusOf } from "../../../packages/client/messenger/src/features/sync/setup-status";
// The mocks the first run's screens build on are the kit's, from `ui.support`.
import { env } from "./ui.support";
import { connection } from "./read-model.support";

const anchor = fileURLToPath(
  new URL(
    "../../../packages/client/messenger/src/ui/primitives/Icon.tsx",
    import.meta.url,
  ),
);
const resolved = (specifier: string) =>
  realpathSync(Bun.resolveSync(specifier, anchor));

// What the first run's screens ask of the system, recorded: the system alerts,
// the system's settings, and where the router was sent (`env.native.routes`).

const native = (await import(resolved("react-native"))) as unknown as {
  Alert: Record<string, unknown>;
  Linking: Record<string, unknown>;
};

/** The system alerts shown, in order. */
export const alerts: { title: string; message: string | undefined }[] = [];
native.Alert.alert = (title: string, message: string | undefined) => {
  alerts.push({ title, message });
};

/**
 * The app's dialogs shown (`dialogs.tell`, `confirm`, …), in order, as the kit's dialog host would
 * draw them: their title and message.
 */
export const told: { title: string; message: string | undefined }[] = [];
const { dialogSlot } = (await import(
  realpathSync(
    fileURLToPath(
      new URL(
        "../../../packages/client/messenger/src/ui/overlays/dialogs.ts",
        import.meta.url,
      ),
    ),
  )
)) as {
  dialogSlot: {
    subscribe: (
      listener: (
        request: r<{ title: string; message?: string }> | null,
      ) => void,
    ) => () => void;
  };
};
dialogSlot.subscribe((request) => {
  if (request !== null)
    told.push({ title: request.title, message: request.message });
});

/** How many times the system's settings for the app were opened. */
export const settings = { opened: 0 };
native.Linking.openSettings = () => {
  settings.opened += 1;
  return Promise.resolve();
};

// A router that records a push as it records a replace; the rest of the mock stays.
const router = {
  push: (href: string) => env.native.routes.push(`push ${href}`),
  replace: (href: string) => env.native.routes.push(`replace ${href}`),
  back: () => env.native.routes.push("back"),
};
const routerModule = {
  ...((await import(resolved("expo-router"))) as Record<string, unknown>),
};
await mock.module(resolved("expo-router"), () => ({
  ...routerModule,
  useRouter: () => router,
  // A screen in the middle of its stack (FirstRunPage asks).
  useNavigation: () => ({
    getState: () => ({ index: 1 }),
    canGoBack: () => true,
    // The page listens for its push's end (FlowPage); this stack has none.
    addListener: () => () => undefined,
  }),
}));

// The first run's import model, built from setup checklists as the screens read it.

/** A setup fact in the state and with the code and counts given (the sync service's reading of one step). */
export function fact(
  id: SetupFact["fact"],
  state: SetupFact["state"],
  more: Partial<SetupFact> = {},
): SetupFact {
  return {
    fact: id,
    state,
    code: state === "done" ? null : "waiting",
    since: "2026-10-17T08:00:00Z",
    budgetMs: 0,
    stuck: false,
    counts: [],
    ...more,
  };
}

/** Conversations received, chats made and messages loaded, as the history fact counts them. */
export const counts = (
  conversations: number,
  chats: number,
  messages: number,
) => [
  { name: "conversations", value: conversations },
  { name: "chats", value: chats },
  { name: "messages", value: messages },
];

const NETWORKS: readonly SourceNetwork[] = [
  "whatsapp",
  "instagram",
  "facebook_messenger",
];

/** The imports of linked apps, one checklist each (the first is WhatsApp), as `usePhoneImports` returns them. */
export function importsOf(...lists: readonly (readonly r<SetupFact>[])[]) {
  return phoneImports(
    setupStatusOf(
      lists.map((_, index) => connection(NETWORKS[index] ?? "whatsapp")),
      lists.map((facts) => ({ data: { facts: [...facts] }, isPending: false })),
    ),
  );
}

/** One linked WhatsApp whose `history_received` fact is this one. */
export function whatsappImport(history: r<SetupFact>) {
  const [app] = importsOf([fact("chat_app_linked", "done"), history]).apps;
  if (app === undefined) throw new Error("no app");
  return app;
}
