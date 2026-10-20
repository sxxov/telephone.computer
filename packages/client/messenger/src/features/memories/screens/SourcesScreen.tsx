import { OpaqueId } from "@common/contracts/source";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useMemo, useRef, useState } from "react";
import { View } from "react-native";
import { ActivityLabel } from "../../../ui/components/ActivityLabel";
import { ConfirmDialog } from "../../../ui/components/ConfirmDialog";
import { SheetHandle, sheetColor } from "../../../ui/components/Sheet";
import { Text } from "../../../ui/components/Text";
import { useTheme } from "../../../ui/theme/useTheme";
import type { LinkedLocalAccount } from "../../../connectors/runtime";
import { chatTitle } from "../../../lib/names";
import { useChatSummary } from "../../chats/api";
import { useLinkedAccounts } from "../../connections/api";
import {
  usePaidAccount,
  type PaidAccount,
  type ReadyAccount,
} from "../../groups/api";
import { useSearchedChat } from "../../search/api";
import { useDeleteMemory } from "../api";
import { SheetClose } from "../components/SheetClose";
import { SourcesContent } from "../components/SourcesContent";
import { deleteDialog, deleteStep } from "../deletion";
import type { FoundMemory } from "../found";
import { chatOfFound, memoryResultOf, type MemoryResult } from "../results";
import { sourceEntries } from "../sources";
import { useMemoryById, useSourceMessages } from "../sources-api";
import { memoriesUnavailableText } from "../text";
import { reading } from "../../../lib/copy";

type RouteParams = {
  memoryId?: string | string[];
  owner?: string | string[];
};

/**
 * What a Sources route names: a memory, and when it is another member's the
 * member who owns it, as the search result said (the server reads it from
 * their database when it is authorized like the search that found it).
 */
type Route = { readonly memoryId: string; readonly owner: string | null };

function routeOf(params: r<RouteParams>): Route | null {
  return OpaqueId.allows(params.memoryId)
    ? {
        memoryId: params.memoryId,
        owner: OpaqueId.allows(params.owner) ? params.owner : null,
      }
    : null;
}

/** What the sheet says when it has no memory to show: the system's activity indicator while it reads, words otherwise. */
function Status(props: r<{ text: string; waiting?: boolean }>) {
  const theme = useTheme();
  return (
    <View style={{ padding: theme.space.xl }}>
      {props.waiting === true ? (
        <ActivityLabel label={props.text} />
      ) : (
        <Text role="body" color="mutedForeground" center>
          {props.text}
        </Text>
      )}
    </View>
  );
}

type SourcesProps = {
  paid: Extract<PaidAccount, { kind: "ready" }>;
  account: ReadyAccount;
  route: Route;
};

/** The sheet's memory as it was first read: deleting it reads it again, as invalidated, and the sheet stays as it was. */
function useFirstRead(found: FoundMemory | null): FoundMemory | null {
  const first = useRef<FoundMemory | null>(null);
  if (first.current === null && found !== null) first.current = found;
  return first.current;
}

/**
 * The memory as a result, with its chat named as the phone names it when the
 * phone lists the chat, else as the network does; and the connection that
 * holds the chat, which the cited messages are looked for through.
 */
function useSourcesChat(found: FoundMemory | null) {
  const linked = useLinkedAccounts();
  const network = found?.chat.network ?? null;
  const connection =
    linked.accounts.find(
      (candidate: r<LinkedLocalAccount>) =>
        candidate.connection.network === network,
    )?.connection ?? null;
  const chatKey = found?.chat.key ?? "";
  const listed = useChatSummary(connection, chatKey).summary;
  const searched = useSearchedChat(connection, chatKey);
  const title = listed === null ? (searched?.title ?? null) : chatTitle(listed);
  const memory: MemoryResult | null = useMemo(() => {
    if (found === null) return null;
    const { key } = found.chat;
    const names = new Map(
      title === null || key === null
        ? []
        : [[key, { chatKey: key, network: found.chat.network, title }]],
    );
    return memoryResultOf(found, chatOfFound(found, names));
  }, [found, title]);
  return { connection, chatKey, memory };
}

/** The memory the sheet shows, and its cited messages as this phone found them. */
function useSourcesModel(props: r<SourcesProps>) {
  const { account, route } = props;
  const read = useMemoryById(account, route.memoryId, route.owner);
  const found = useFirstRead(
    read.data?.kind === "memory" ? read.data.memory : null,
  );
  const { connection, chatKey, memory } = useSourcesChat(found);
  // Only the person's own memory's messages are on this phone to look for.
  const ids = useMemo(
    () =>
      memory === null || memory.owner.kind !== "own"
        ? []
        : memory.citations.map(
            (citation: r<{ sourceMessageId: string }>) =>
              citation.sourceMessageId,
          ),
    [memory],
  );
  const messages = useSourceMessages(connection, chatKey, route.memoryId, ids);
  const entries = useMemo(
    () =>
      memory === null
        ? []
        : sourceEntries(memory.citations, memory.owner, messages),
    [memory, messages],
  );
  return { memory, entries, read: read.data ?? null, failed: read.isError };
}

/** What the sheet says while it has no memory to show, and whether it is still reading. */
function missingText(model: r<ReturnType<typeof useSourcesModel>>): {
  text: string;
  waiting: boolean;
} {
  if (model.failed || model.read?.kind === "unavailable")
    return {
      text: "Couldn't read this memory just now. Close this and try again.",
      waiting: false,
    };
  if (model.read === null)
    return { text: reading("this memory"), waiting: true };
  return {
    text: "This memory is no longer available. Close this and search again.",
    waiting: false,
  };
}

function Sources(props: r<SourcesProps>) {
  const router = useRouter();
  const model = useSourcesModel(props);
  const { memory, entries } = model;
  const remove = useDeleteMemory(props.account);
  const [asking, setAsking] = useState(false);
  if (memory === null) return <Status {...missingText(model)} />;
  return (
    <>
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
        onDelete={() => setAsking(true)}
        onBackToSearch={() => router.back()}
      />
      <ConfirmDialog
        {...deleteDialog({
          visible: asking,
          onDelete: () => {
            setAsking(false);
            remove.mutate(memory.id);
          },
          onCancel: () => setAsking(false),
        })}
      />
    </>
  );
}

/**
 * The messages a memory comes from (`/memories/sources`), as the platform's
 * own sheet over Search (the route holds its detents, `SOURCES_SHEET`) with a
 * drag handle (C137): the bar has the title and the system Close button, and the body is a native
 * form with the memory, who it belongs to, the messages it cites (their text
 * only for the person's own memory, and only while the message is still on
 * this phone), and for the person's own memory a destructive Delete confirmed
 * by the system.
 */
export function SourcesScreen() {
  const theme = useTheme();
  const route = routeOf(useLocalSearchParams<RouteParams>());
  const paid = usePaidAccount();
  return (
    <View style={{ flex: 1, backgroundColor: sheetColor(theme) }}>
      <SheetClose />
      {/* M3's drag handle: Android's form sheet draws none; iOS draws its grabber itself, so the kit's draws nothing there. */}
      <SheetHandle />
      {route === null ? (
        <Status text="Open sources from a memory in Search." />
      ) : paid.kind !== "ready" ? (
        <Status text={memoriesUnavailableText(paid.kind)} />
      ) : (
        <Sources paid={paid} account={paid.account} route={route} />
      )}
    </View>
  );
}
