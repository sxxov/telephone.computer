import { ChatKey } from "@common/contracts/primitives";
import { OpaqueId, SourceNetwork } from "@common/contracts/source";
import { useQueryClient } from "@tanstack/react-query";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useMemo, useState } from "react";
import { View } from "react-native";
import { BottomSheet } from "../../../ui/components/BottomSheet";
import { ConfirmDialog } from "../../../ui/components/ConfirmDialog";
import { GlassIconButton } from "../../../ui/components/GlassIconButton";
import { Text } from "../../../ui/components/Text";
import { useTheme } from "../../../ui/theme/useTheme";
import type { LinkedLocalAccount } from "../../../connectors/runtime";
import { useChatSummary } from "../../chats/api";
import { useLinkedAccounts } from "../../connections/api";
import {
  usePaidAccount,
  type PaidAccount,
  type ReadyAccount,
} from "../../groups/api";
import { useSearchedChat } from "../../search/api";
import { useDeleteMemory } from "../api";
import { SourcesContent } from "../components/SourcesContent";
import { deleteDialog, deleteStep } from "../deletion";
import { ownMemoryResults, type MemoryResult } from "../results";
import { useChatSpaces } from "../search-api";
import { sourceEntries } from "../sources";
import { findCachedMemory, useSourceMessages } from "../sources-api";
import { memoriesUnavailableText } from "../text";

type RouteParams = {
  memoryId?: string | string[];
  chatKey?: string | string[];
  network?: string | string[];
};

/** What a Sources route names: a memory of a chat on a network. */
type Route = {
  readonly memoryId: string;
  readonly chatKey: string;
  readonly network: SourceNetwork;
};

function routeOf(params: r<RouteParams>): Route | null {
  return OpaqueId.allows(params.memoryId) &&
    ChatKey.allows(params.chatKey) &&
    SourceNetwork.allows(params.network)
    ? {
        memoryId: params.memoryId,
        chatKey: params.chatKey,
        network: params.network,
      }
    : null;
}

function Status(props: r<{ text: string }>) {
  const theme = useTheme();
  return (
    <View style={{ paddingVertical: theme.space.xxl }}>
      <Text role="body" color="labelSecondary" center>
        {props.text}
      </Text>
    </View>
  );
}

type SourcesProps = {
  paid: Extract<PaidAccount, { kind: "ready" }>;
  account: ReadyAccount;
  route: Route;
};

/** The memory the sheet shows, and its cited messages as this phone found them. */
function useSourcesModel(props: r<SourcesProps>) {
  const { account, route } = props;
  const cache = useQueryClient();
  // The memory is the one Search read; it is taken when the sheet opens, so
  // deleting it (which reads the lists again) leaves the sheet as it was.
  const [found] = useState(() =>
    findCachedMemory(cache, account.userId, route.chatKey, route.memoryId),
  );
  const linked = useLinkedAccounts();
  const connection =
    linked.accounts.find(
      (candidate: r<LinkedLocalAccount>) =>
        candidate.connection.network === route.network,
    )?.connection ?? null;
  const listed = useChatSummary(connection, route.chatKey).summary;
  const searched = useSearchedChat(connection, route.chatKey);
  const spaceName = useChatSpaces(props.paid)(route.chatKey);
  const title = listed?.title ?? searched?.title ?? "Chat";
  const memory: MemoryResult | null = useMemo(
    () =>
      found === null
        ? null
        : (ownMemoryResults(
            [found],
            { chatKey: route.chatKey, network: route.network, title },
            spaceName,
          )[0] ?? null),
    [found, route.chatKey, route.network, title, spaceName],
  );
  const ids = useMemo(
    () =>
      memory?.citations.map(
        (citation: r<{ sourceMessageId: string }>) => citation.sourceMessageId,
      ) ?? [],
    [memory],
  );
  const read = useSourceMessages(
    connection,
    route.chatKey,
    route.memoryId,
    ids,
  );
  const entries = useMemo(
    () =>
      memory === null
        ? []
        : sourceEntries(memory.citations, memory.owner, read),
    [memory, read],
  );
  return { memory, entries };
}

function Sources(props: r<SourcesProps>) {
  const router = useRouter();
  const { memory, entries } = useSourcesModel(props);
  const remove = useDeleteMemory(props.account);
  const [asking, setAsking] = useState(false);
  if (memory === null)
    return (
      <Status text="This memory is no longer in your search. Close this and search again." />
    );
  return (
    <>
      <SourcesContent
        memory={memory}
        sources={entries}
        step={deleteStep({ status: remove.status, data: remove.data })}
        now={Date.now()}
        onOpenInChat={() =>
          router.dismissTo({
            pathname: "/chats/[chatKey]",
            params: {
              chatKey: props.route.chatKey,
              network: props.route.network,
            },
          })
        }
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
 * The messages a memory comes from (`/memories/sources`), as a
 * sheet over Search: the memory, who it belongs to, the messages it cites
 * (their text only for the person's own memory, and only while the message is
 * still on this phone), and for the person's own memory a Delete.
 */
export function SourcesScreen() {
  const router = useRouter();
  const route = routeOf(useLocalSearchParams<RouteParams>());
  const paid = usePaidAccount();
  const close = () => router.back();
  return (
    <BottomSheet
      visible
      docked
      dim
      label="Sources"
      maxHeightRatio={0.74}
      onClose={close}
      corner={
        <GlassIconButton label="Close sources" icon="close" onPress={close} />
      }
    >
      {route === null ? (
        <Status text="Open sources from a memory in Search." />
      ) : paid.kind !== "ready" ? (
        <Status text={memoriesUnavailableText(paid.kind)} />
      ) : (
        <Sources paid={paid} account={paid.account} route={route} />
      )}
    </BottomSheet>
  );
}
