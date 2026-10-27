import { useLocalSearchParams, useRouter } from "expo-router";
import { dialogs, EmptyState, SheetScreen } from "../../../ui";
import { usePaidAccount } from "../../groups/api";
import { useDeleteMemory } from "../api";
import { SourcesContent } from "../components/SourcesContent";
import { askToDelete, deleteStep } from "../deletion";
import {
  missingText,
  routeOf,
  useSourcesModel,
  type RouteParams,
  type SourcesProps,
} from "../sources-model";
import { memoriesUnavailableText } from "../text";

/** What the sheet says when it has no memory to show: the spinner while it reads, words otherwise. */
function Status(props: r<{ text: string; body?: string; waiting?: boolean }>) {
  return (
    <EmptyState
      state={props.waiting === true ? "loading" : "empty"}
      icon="memory"
      title={props.text}
      {...(props.body === undefined ? {} : { body: props.body })}
    />
  );
}

function Sources(props: r<SourcesProps>) {
  const router = useRouter();
  const model = useSourcesModel(props);
  const { memory, entries } = model;
  const remove = useDeleteMemory(props.account);
  if (memory === null) return <Status {...missingText(model)} />;
  return (
    <SourcesContent
      memory={memory}
      sources={entries}
      step={deleteStep({ status: remove.status, data: remove.data })}
      now={Date.now()}
      onOpenInChat={() => {
        const { chatKey, network } = memory.chat;
        if (chatKey === null || network === null) return;
        router.dismissTo({
          pathname: "/chats/[chatKey]",
          params: { chatKey, network },
        });
      }}
      onDelete={() => {
        void askToDelete(dialogs.confirm, () => remove.mutate(memory.id));
      }}
      onBackToSearch={() => router.back()}
    />
  );
}

/**
 * The messages a memory comes from (`/memories/sources`): the platform's own
 * sheet over Search (the route holds its detents, `SOURCES_SHEET`) on the
 * kit's `SheetScreen`, titled Sources on both platforms (R3-34), with the
 * system Close in its bar on iOS and M3's handle on Android, the list right
 * under the title (R3-33) and its groups lighter than the sheet (§0 R-1,
 * R3-35): the memory, who it belongs to, the messages it cites (their text
 * only for the person's own memory, and only while the message is still on
 * this phone), and for the person's own memory a destructive Delete
 * confirmed by the system.
 */
export function SourcesScreen() {
  const router = useRouter();
  const route = routeOf(useLocalSearchParams<RouteParams>());
  const paid = usePaidAccount();
  return (
    <SheetScreen title="Sources" onClose={() => router.back()}>
      {route === null ? (
        <Status
          text="No memory to show"
          body="Open sources from a memory in Search."
        />
      ) : paid.kind !== "ready" ? (
        <Status text={memoriesUnavailableText(paid.kind)} />
      ) : (
        <Sources paid={paid} account={paid.account} route={route} />
      )}
    </SheetScreen>
  );
}
