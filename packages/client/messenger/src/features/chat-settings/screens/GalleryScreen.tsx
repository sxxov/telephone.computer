import type { GalleryItem, GalleryTab } from "@common/contracts/native/gallery";
import SegmentedControl from "@expo/ui/community/segmented-control";
import { FlashList } from "@shopify/flash-list";
import * as Sentry from "@sentry/react-native";
import { Stack, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { Linking, Pressable, View, useWindowDimensions } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Text } from "../../../ui/components/Text";
import { useTheme } from "../../../ui/theme/useTheme";
import { useLinkedAccounts } from "../../connections/api";
import {
  useConversationTarget,
  type ConversationTarget,
} from "../../conversation/api";
import { useGallery } from "../api";
import { FileRow, LinkRow } from "../components/GalleryRows";
import { Thumbnail } from "../components/Thumbnail";
import {
  GALLERY_TABS,
  galleryCounts,
  galleryItems,
  tabTitle,
} from "../gallery";

const MEDIA_COLUMNS = 3;
const MEDIA_GAP = 2;
const EMPTY: Record<GalleryTab, string> = {
  media: "No photos or videos yet.",
  links: "No links yet.",
  docs: "No files yet.",
};

function Status(props: r<{ text: string; retry?: () => void }>) {
  const theme = useTheme();
  return (
    <View
      style={{
        padding: theme.space.xl,
        alignItems: "center",
        gap: theme.space.md,
      }}
    >
      <Text role="body" color="labelSecondary" center>
        {props.text}
      </Text>
      {props.retry !== undefined && (
        <Pressable accessibilityRole="button" onPress={props.retry}>
          <Text role="body" color="tint">
            Try again
          </Text>
        </Pressable>
      )}
    </View>
  );
}

function openLink(url: string): void {
  const address = /^www\./iu.test(url) ? `https://${url}` : url;
  Linking.openURL(address).catch((error: unknown) =>
    Sentry.captureException(error),
  );
}

function Shelf(props: r<{ target: ConversationTarget; tab: GalleryTab }>) {
  const { target, tab } = props;
  const window = useWindowDimensions();
  const gallery = useGallery(target, tab);
  const items = galleryItems(gallery.data?.pages ?? []);
  const now = Date.now();
  const media = tab === "media";
  const size = (window.width - (MEDIA_COLUMNS - 1) * MEDIA_GAP) / MEDIA_COLUMNS;
  if (gallery.isPending) return <Status text="Reading…" />;
  if (gallery.isError && items.length === 0)
    return (
      <Status
        text="Couldn't read this chat's gallery."
        retry={() => void gallery.refetch()}
      />
    );
  if (items.length === 0) return <Status text={EMPTY[tab]} />;
  return (
    <FlashList
      key={tab}
      data={items}
      numColumns={media ? MEDIA_COLUMNS : 1}
      keyExtractor={(item: r<GalleryItem>) =>
        `${item.event.messageId}:${item.event.partId}`
      }
      renderItem={({ item }) => {
        if (tab === "docs") return <FileRow item={item} now={now} />;
        if (tab === "links")
          return <LinkRow item={item} now={now} onOpen={openLink} />;
        return (
          <View style={{ padding: MEDIA_GAP / 2 }}>
            <Thumbnail
              connection={target.connection}
              event={item.event}
              size={size - MEDIA_GAP}
            />
          </View>
        );
      }}
      onEndReached={() => {
        if (gallery.hasNextPage && !gallery.isFetching)
          void gallery.fetchNextPage();
      }}
      onEndReachedThreshold={1}
    />
  );
}

function Gallery(props: r<{ target: ConversationTarget }>) {
  const [tab, setTab] = useState<GalleryTab>("media");
  const theme = useTheme();
  const counts = galleryCounts(useGallery(props.target, tab).data?.pages);
  return (
    <>
      <View style={{ padding: theme.space.lg }}>
        <SegmentedControl
          values={GALLERY_TABS.map((each: GalleryTab) =>
            tabTitle(each, counts),
          )}
          selectedIndex={GALLERY_TABS.indexOf(tab)}
          onChange={(event) =>
            setTab(GALLERY_TABS[event.nativeEvent.selectedSegmentIndex] ?? tab)
          }
        />
      </View>
      <Shelf target={props.target} tab={tab} />
    </>
  );
}

/**
 * A chat's gallery (`/chat-gallery/[chatKey]`, M14): the photos and videos,
 * the messages with links and the files, one shelf at a time under the
 * platform's own header and segmented control. Photos are read from the
 * source as they come on screen; the screen is minimal until the native list
 * (NU-10) replaces it.
 */
export function GalleryScreen() {
  const params = useLocalSearchParams<{ chatKey: string; network: string }>();
  const linked = useLinkedAccounts();
  const target = useConversationTarget(params, linked.accounts);
  return (
    <SafeAreaView edges={["bottom"]} style={{ flex: 1 }}>
      <Stack.Screen options={{ title: "Media, Links and Docs" }} />
      {target === null || target.chat === null ? (
        <Status text="This chat is not on this phone." />
      ) : (
        <Gallery target={target} />
      )}
    </SafeAreaView>
  );
}
