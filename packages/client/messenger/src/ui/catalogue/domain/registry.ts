import { entry } from "../entry";
import type { CataloguePage } from "../types";
import {
  BubblePage,
  ChatRowPage,
  ComposerPage,
  ConversationHeaderPage,
  InlineSuggestionsPage,
  MediaViewerPage,
  MemoryRowPage,
  TimelinePage,
} from "./pages";
import { MediaGridPage, MediaStripPage, MediaTilePage } from "./galleryPages";

/** The pages of `src/ui/domain/chats` (UL-20 owns them). */
export const CHAT_PAGES: readonly CataloguePage[] = [
  entry("chat-row", "Chat row", ["ChatRow"], ChatRowPage),
];

/** The pages of `src/ui/domain/conversation` (UL-21 owns them). */
export const CONVERSATION_PAGES: readonly CataloguePage[] = [
  entry("bubble", "Bubble", ["Bubble"], BubblePage),
  entry("timeline", "Timeline", ["Timeline"], TimelinePage, "screen"),
  entry(
    "conversation-header",
    "Conversation header",
    ["ConversationHeader"],
    ConversationHeaderPage,
  ),
  entry("composer", "Composer", ["Composer"], ComposerPage),
  entry(
    "inline-suggestions",
    "Inline suggestions",
    ["InlineSuggestions"],
    InlineSuggestionsPage,
  ),
  entry(
    "media-viewer",
    "Media viewer",
    ["MediaViewer"],
    MediaViewerPage,
    "screen",
  ),
];

/** The pages of `src/ui/domain/memories` (UL-22 owns them). */
export const MEMORY_PAGES: readonly CataloguePage[] = [
  entry("memory-row", "Memory row", ["MemoryRow"], MemoryRowPage),
];

/** The pages of `src/ui/domain/gallery` (UL-23 owns them). */
export const GALLERY_PAGES: readonly CataloguePage[] = [
  entry("media-tile", "Media tile", ["MediaTile"], MediaTilePage),
  entry("media-strip", "Media strip", ["MediaStrip"], MediaStripPage, "form"),
  entry("media-grid", "Media grid", ["MediaGrid"], MediaGridPage, "screen"),
];
