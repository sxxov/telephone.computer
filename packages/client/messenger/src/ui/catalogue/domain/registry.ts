import { entry } from "../entry";
import type { CataloguePage } from "../types";
import {
  ComposerDockPage,
  InlineSuggestionsPage,
  ReplyStripPage,
  SendRowPage,
  TimelinePage,
} from "./conversation";
import { BubblePage } from "./bubblePage";
import { MessageSkeletonPage } from "./loading";
import { ReplySheetPage } from "./replySheet";
import { MediaGridPage, MediaStripPage, MediaTilePage } from "./galleryPages";
import { ChatRowPage, MemoryRowPage } from "./pages";
import {
  EmojiPickerPage,
  ReactionsRowPage,
  SelectedRowPage,
} from "./selection";
import { ComposerPage } from "./composer";
import { ConversationHeaderPage } from "./header";
import { MediaViewerPage, MessageFilePage, MessagePhotoPage } from "./media";

/** The pages of `src/ui/domain/chats` (UL-20 owns them). */
export const CHAT_PAGES: readonly CataloguePage[] = [
  entry("chat-row", "Chat row", ["ChatRow"], ChatRowPage),
];

/** The pages of `src/ui/domain/conversation` (UL-21 owns them). */
export const CONVERSATION_PAGES: readonly CataloguePage[] = [
  entry(
    "bubble",
    "Bubble",
    [
      "Bubble",
      "NameLine",
      "QuoteBox",
      "QuoteFrame",
      "Meta",
      "RemovedNotice",
      "Sparkle",
      "Ticks",
    ],
    BubblePage,
  ),
  entry(
    "timeline",
    "Timeline",
    [
      "Timeline",
      "MessageRow",
      "SwipeToReply",
      "ChatScrollView",
      "ChatScrollContext",
      "Held",
    ],
    TimelinePage,
    "screen",
  ),
  entry(
    "reply-sheet",
    "Reply sheet",
    ["ReplySheet", "SuggestionList", "AskField"],
    ReplySheetPage,
  ),
  entry("reply-strip", "Reply strip", ["ReplyStrip"], ReplyStripPage),
  entry(
    "message-list-skeleton",
    "Message list skeleton",
    ["MessageListSkeleton", "Arrival"],
    MessageSkeletonPage,
  ),
  entry(
    "send-row",
    "Send row",
    ["SendRow", "SendAttachment", "RiseIn"],
    SendRowPage,
  ),
  entry(
    "composer-dock",
    "Composer dock",
    ["ComposerDock", "FloatingLayer", "ConversationFrame"],
    ComposerDockPage,
    "screen",
  ),
  entry(
    "conversation-header",
    "Conversation header",
    ["ConversationHeader", "TitleGlass"],
    ConversationHeaderPage,
  ),
  entry("composer", "Composer", ["Composer"], ComposerPage),
  entry(
    "inline-suggestions",
    "Inline suggestions",
    ["InlineSuggestions", "RepliedQuote"],
    InlineSuggestionsPage,
  ),
  entry("reactions-row", "Reactions row", ["ReactionsRow"], ReactionsRowPage),
  entry("emoji-picker", "Emoji picker", ["EmojiPicker"], EmojiPickerPage),
  entry("selected-row", "Selected row", ["SelectedRow"], SelectedRowPage),
  entry(
    "media-viewer",
    "Media viewer",
    ["MediaViewer", "MediaZoomIos", "MediaZoomAndroid"],
    MediaViewerPage,
    "screen",
  ),
  entry("message-photo", "Message photo", ["MessagePhoto"], MessagePhotoPage),
  entry("message-file", "Message file", ["MessageFile"], MessageFilePage),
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
