import type { GalleryItem, GalleryTab } from "@common/contracts/native/gallery";
import { useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { notOnThisPhone } from "../../../lib/copy";
import {
  Box,
  EmptyState,
  FormScreen,
  MediaGrid,
  PagedSection,
  type PagedSectionProps,
} from "../../../ui";
import { useLinkedAccounts } from "../../connections/api";
import {
  useConversationTarget,
  type ConversationTarget,
} from "../../conversation/api";
import { useRememberedShape } from "../../last-known";
import { useGalleryOpen } from "../../media/gallery-open";
import { openGalleryLink, useGallery } from "../api";
import { GalleryScopes } from "../components/GalleryScopes";
import { Thumbnail } from "../components/Thumbnail";
import {
  fileRowOf,
  galleryCounts,
  keyOf,
  linkRowOf,
  shelfOf,
} from "../gallery";
import { textRowContent, type TextRow } from "../rows";

/** What each shelf holds, for the words its section says while it reads: "Show more links". */
const NOUN: Record<GalleryTab, string> = {
  media: "photos and videos",
  links: "links",
  docs: "files",
};

const EMPTY: Record<GalleryTab, string> = {
  media: "No photos or videos yet.",
  links: "No links yet.",
  docs: "No files yet.",
};

/** What a link's or a file's row will be while the first page is read: its words and the line under them (C146). */
const SHELF_ROWS = {
  subtitle: true,
  rows: 2,
  label: "Loading",
} as const;

/** The links or files shelf, or the media shelf's state before its grid: the form's own rows, read a page at a time. */
function TextShelf(
  props: r<{
    tab: GalleryTab;
    /** The name this shelf's row count is kept under (C146). */
    remember: string;
    read: PagedSectionProps<TextRow>["read"];
  }>,
) {
  const skeleton = useRememberedShape(SHELF_ROWS, props.remember, props.read);
  return (
    <FormScreen>
      <PagedSection
        noun={NOUN[props.tab]}
        empty={EMPTY[props.tab]}
        read={props.read}
        skeleton={skeleton}
        row={(row: r<TextRow>) => textRowContent(row, openGalleryLink)}
      />
    </FormScreen>
  );
}

/** One shelf: the photos as a grid, the links and files as the form's own rows. */
function Shelf(props: r<{ target: ConversationTarget; tab: GalleryTab }>) {
  const { target, tab } = props;
  const gallery = useGallery(target, tab);
  const open = useGalleryOpen(target.connection);
  const { items, state } = shelfOf(gallery);
  const hasMore = !gallery.placeholder && gallery.hasMore;
  if (tab === "media" && state === "ready")
    return (
      <MediaGrid
        items={items}
        keyOf={keyOf}
        tile={(item: r<GalleryItem>) => (
          <Thumbnail
            connection={target.connection}
            event={item.event}
            onPress={() => open(item)}
          />
        )}
        {...(hasMore && !gallery.loadingMore
          ? { onEnd: gallery.loadMore }
          : {})}
      />
    );
  const now = Date.now();
  const rowOf = tab === "docs" ? fileRowOf : linkRowOf;
  return (
    <TextShelf
      tab={tab}
      remember={`chat.gallery.${tab}.${target.chatKey}`}
      read={{
        items: tab === "media" ? [] : items.map((item) => rowOf(item, now)),
        state,
        failed: gallery.failed,
        hasMore,
        loadingMore: gallery.loadingMore,
        loadMore: gallery.loadMore,
        retry: gallery.retry,
      }}
    />
  );
}

function Gallery(props: r<{ target: ConversationTarget }>) {
  const [tab, setTab] = useState<GalleryTab>("media");
  const counts = galleryCounts(useGallery(props.target, tab).pages);
  return (
    <Box layout={{ flex: "fill" }}>
      <GalleryScopes tab={tab} counts={counts} onSelect={setTab} />
      <Shelf target={props.target} tab={tab} />
    </Box>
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
  const linked = useLinkedAccounts();
  const target = useConversationTarget(params, linked.accounts);
  if (target === null || target.chat === null)
    return <EmptyState title={notOnThisPhone("chat")} />;
  return <Gallery target={target} />;
}
