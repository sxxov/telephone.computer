import type { GalleryTab } from "@common/contracts/native/gallery";
import * as Sentry from "@sentry/react-native";
import { useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { Linking, View } from "react-native";
import { Text } from "../../../ui/components/Text";
import { useTheme } from "../../../ui/theme/useTheme";
import { useLinkedAccounts } from "../../connections/api";
import {
  useConversationTarget,
  type ConversationTarget,
} from "../../conversation/api";
import { FormScreen } from "../../../ui/form/FormScreen";
import { useGalleryOpen } from "../../media/gallery-open";
import { useGallery } from "../api";
import { GalleryScopes } from "../components/GalleryScopes";
import { MediaGrid } from "../components/MediaGrid";
import { PagedRows } from "../components/PagedRows";
import {
  fileRowOf,
  galleryCounts,
  linkAddress,
  linkRowOf,
  shelfOf,
} from "../gallery";
import { moreOf } from "../paging";
import { couldNotRead, notOnThisPhone } from "../../../lib/copy";

const EMPTY: Record<GalleryTab, string> = {
  media: "No photos or videos yet.",
  links: "No links yet.",
  docs: "No files yet.",
};

/** What a shelf says in place of rows. */
function textsOf(tab: GalleryTab) {
  return {
    reading: "Reading…",
    failed: couldNotRead("this chat's gallery"),
    empty: EMPTY[tab],
  };
}

function openLink(url: string): void {
  Linking.openURL(linkAddress(url)).catch((error: unknown) =>
    Sentry.captureException(error),
  );
}

/** One shelf: the photos as a grid, the links and files as the form's own rows. */
function Shelf(props: r<{ target: ConversationTarget; tab: GalleryTab }>) {
  const { target, tab } = props;
  const gallery = useGallery(target, tab);
  const open = useGalleryOpen(target.connection);
  const { items, state } = shelfOf(gallery);
  const more = gallery.placeholder ? null : moreOf(gallery);
  if (tab === "media" && state === "ready")
    return (
      <MediaGrid
        target={target}
        items={items}
        onEnd={more === null || more.loading ? null : more.onLoad}
        onOpen={open}
      />
    );
  const now = Date.now();
  const rowOf = tab === "docs" ? fileRowOf : linkRowOf;
  return (
    <FormScreen grouped>
      <PagedRows
        state={state}
        texts={textsOf(tab)}
        onRetry={gallery.retry}
        rows={tab === "media" ? [] : items.map((item) => rowOf(item, now))}
        more={more}
        onOpenLink={openLink}
      />
    </FormScreen>
  );
}

function Gallery(props: r<{ target: ConversationTarget }>) {
  const [tab, setTab] = useState<GalleryTab>("media");
  const counts = galleryCounts(useGallery(props.target, tab).pages);
  return (
    <View style={{ flex: 1 }}>
      <GalleryScopes tab={tab} counts={counts} onSelect={setTab} />
      <Shelf target={props.target} tab={tab} />
    </View>
  );
}

/**
 * A chat's gallery (`/chat-gallery/[chatKey]`, M14): the photos and videos,
 * the messages with links and the files, one shelf at a time under the
 * platform's own bar, whose segmented control picks the shelf. Photos are read
 * from the source as they come on screen and open in the photo viewer when
 * tapped (a video opens in the system's viewer); links open in the system's handler.
 */
export function GalleryScreen() {
  const params = useLocalSearchParams<{ chatKey: string; network: string }>();
  const theme = useTheme();
  const linked = useLinkedAccounts();
  const target = useConversationTarget(params, linked.accounts);
  if (target === null || target.chat === null)
    return (
      <View style={{ padding: theme.space.xl }}>
        <Text role="body" color="mutedForeground" center>
          {notOnThisPhone("chat")}
        </Text>
      </View>
    );
  return <Gallery target={target} />;
}
