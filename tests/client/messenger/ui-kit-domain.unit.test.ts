import { expect, test } from "bun:test";
import {
  createElement,
  draw,
  nodes,
  styleOf,
  text,
  useThemeKind,
  type Component,
} from "./ui.support";
import { folderContract, kitModule, noop } from "./ui-kit.support";

// RFC §7.10: ChatRow; Bubble, the Timeline shell, ConversationHeader, Composer, the inline suggestions,
// MediaViewer; MemoryRow; the gallery's MediaTile, MediaStrip and MediaGrid (UL-23). Each area's screen card
// (UL-20…UL-23) owns its subfolder.
const avatar = { name: "Family", badge: "whatsapp" };

folderContract("domain/chats", ["ChatRow"], {
  ChatRow: {
    props: {
      title: "Family",
      preview: "See you at 8",
      time: "09:41",
      unread: 2,
      avatar,
      onPress: noop,
    },
    shows: "See you at 8",
  },
});

folderContract(
  "domain/conversation",
  [
    "Arrival",
    "AskField",
    "Bubble",
    "Composer",
    "ComposerDock",
    "ConversationFrame",
    "ConversationHeader",
    "EmojiPicker",
    "FloatingLayer",
    "InlineSuggestions",
    "MediaViewer",
    "MessageFile",
    "MessageListSkeleton",
    "MessagePhoto",
    "MessageRow",
    "ReactionsRow",
    "RepliedQuote",
    "ReplySheet",
    "ReplyStrip",
    "RiseIn",
    "SelectedRow",
    "SendAttachment",
    "SendRow",
    "Sparkle",
    "SuggestionList",
    "SwipeToReply",
    "Timeline",
    "useBarUnder",
    "useBubbleWidth",
  ],
  {
    Arrival: {
      props: {
        ready: true,
        drawn: true,
        skeleton: "Loading messages",
        skeletonAfter: 100,
        children: "Hello",
      },
      shows: "Hello",
    },
    AskField: {
      props: {
        text: "",
        state: { status: "failed", reason: "Could not ask" },
        autoFocus: false,
        onChange: noop,
        onSubmit: noop,
        onFocus: noop,
      },
      shows: "Could not ask",
    },
    Bubble: {
      props: {
        view: {
          mine: false,
          corners: {
            topLeft: 18,
            topRight: 18,
            bottomRight: 18,
            bottomLeft: 6,
          },
          name: { text: "Aisha", note: null, seed: "aisha" },
          quote: null,
          text: "Hello",
          removed: false,
          time: "09:41",
          sentAt: 0,
          edited: false,
          status: null,
          photo: false,
          label: "Aisha, Hello, 09:41",
        },
        words: () => "Hello",
        media: null,
        sparkle: null,
      },
      shows: "Aisha",
    },
    ComposerDock: {
      props: { bottom: 0, onHeight: noop, dimmed: true, children: "Composer" },
      shows: "Composer",
    },
    ConversationFrame: { props: { children: "Page" }, shows: "Page" },
    FloatingLayer: {
      props: { keyboardOffset: 0, children: "Float" },
      shows: "Float",
    },
    Composer: {
      props: {
        text: "",
        onChange: noop,
        placeholder: "Message",
        canSend: false,
        onSend: noop,
        sendLabel: "Send",
        attach: {
          label: "Attach",
          items: [{ key: "photo", label: "Photo", icon: "photo" }],
          onSelect: noop,
        },
        refine: { label: "Refine with a prompt", onPress: noop },
      },
      shows: "Message",
      symbols: ["add", "send", "wand", "photo", "check"],
    },
    ConversationHeader: {
      props: {
        title: "Family",
        network: "whatsapp",
        members: "5 members",
        avatar: { name: "Family", kind: "group" },
        onPress: noop,
        accessibilityLabel: "Family, 5 members. Open chat settings",
      },
      shows: "5 members",
    },
    InlineSuggestions: {
      props: {
        bubble: "Hi",
        shown: true,
        replied: null,
        suggestions: ["On my way"],
        status: null,
        onFill: noop,
      },
      shows: "On my way",
    },
    MediaViewer: {
      props: {
        uri: "file:///photo.jpg",
        accessibilityLabel: "A photo",
        loadingLabel: "Loading photo…",
        onClose: noop,
      },
      shows: "A photo",
    },
    MessageFile: {
      props: {
        title: "Voice message",
        onOpen: noop,
        openLabel: "Open Voice message",
      },
      shows: "Voice message",
    },
    MessagePhoto: {
      props: {
        frame: {
          corners: {
            topLeft: 15,
            topRight: 15,
            bottomRight: 15,
            bottomLeft: 3,
          },
          pill: "08:46",
        },
        uri: "file:///photo.jpg",
        drawn: true,
        label: "A photo",
        openLabel: "Open photo",
        onOpen: noop,
      },
      shows: "08:46",
    },
    MessageListSkeleton: {
      props: { bottom: 0, group: false },
    },
    MessageRow: {
      props: {
        mine: false,
        avatar: "none",
        gap: "run",
        photo: null,
        bubble: "Hello",
        grouped: false,
      },
      shows: "Hello",
    },
    ReactionsRow: {
      props: {
        options: [
          {
            emoji: "👍",
            label: "Thumbs up",
            accessibilityLabel: "React with Thumbs up",
          },
        ],
        onReact: noop,
      },
      shows: "React with Thumbs up",
    },
    RepliedQuote: { props: { name: "Daniel", text: "On it" }, shows: "On it" },
    ReplySheet: {
      props: {
        maxHeight: 400,
        replied: null,
        suggestions: "Yes",
        ask: "Ask",
        onCollapse: noop,
        collapseLabel: "Hide reply suggestions",
        onLayout: noop,
      },
      shows: "Yes",
    },
    ReplyStrip: {
      props: {
        name: "Mei",
        text: "Hi",
        count: 3,
        expand: { onPress: noop, label: "Show 3 reply suggestions" },
        replyingLabel: "Replying to Mei",
        onClose: noop,
        closeLabel: "Cancel reply",
      },
      // On iOS the strip draws nothing of its own: it places its glass shape in the composer's host (read in reply-sheet-views).
      quiet: true,
    },
    EmojiPicker: {
      props: {
        open: true,
        onDismiss: noop,
        onPick: noop,
        title: "Choose a reaction",
        fieldHint: "Or type any emoji",
      },
      shows: "Choose a reaction",
    },
    RiseIn: {
      props: { rise: true, children: "Just sent" },
      shows: "Just sent",
    },
    SendAttachment: {
      props: { icon: "photo", label: "Photo: a.jpg" },
      shows: "Photo: a.jpg",
    },
    SendRow: {
      props: {
        bubble: "Hello",
        failed: true,
        outcome: { text: "Not sent ·", failure: true },
        gap: "run",
      },
      shows: "Not sent ·",
    },
    Sparkle: { props: { count: 2, tone: "tint" } },
    SuggestionList: {
      props: { items: [{ key: "a", text: "Yes" }], onPick: noop },
      shows: "Yes",
    },
    SwipeToReply: {
      props: { enabled: true, onReply: noop, children: "Hello" },
      shows: "Hello",
    },
    SelectedRow: {
      props: { mine: false, children: "Hello" },
      shows: "Hello",
    },
    Timeline: {
      props: {
        rows: [{ kind: "message", key: "1", text: "Hello" }],
        typeOf: () => "text",
        renderMessage: (row: r<{ text: string }>) => row.text,
        extraData: null,
        start: { text: "Start of this chat on this phone." },
        onVisible: noop,
        footer: null,
        anchor: {
          attach: noop,
          onScroll: noop,
          onLayout: noop,
          onContentSizeChange: noop,
          onCommit: noop,
          setPadding: noop,
          lift: noop,
          letGo: noop,
          release: noop,
        },
        inset: { top: 0, bottom: 0 },
        keyboardOffset: 0,
        lift: null,
      },
      shows: "Hello",
    },
    useBarUnder: { props: {}, hook: true, quiet: true },
    useBubbleWidth: { props: { indented: true }, hook: true, quiet: true },
  },
);

folderContract("domain/memories", ["MemoryRow"], {
  MemoryRow: {
    props: {
      text: "Dinner on Friday at 8",
      owner: "Yours",
      source: { title: "Tan family · 12 Oct", network: "whatsapp" },
      space: "Family Space",
      sources: "2 sources",
      onPress: noop,
    },
    shows: "Dinner on Friday at 8",
  },
});

const gallery = await kitModule("domain/gallery/index.ts");
const video = createElement(gallery.MediaTile, {
  key: "1",
  label: "Video, 0:42",
  video: true,
});

folderContract("domain/gallery", ["MediaGrid", "MediaStrip", "MediaTile"], {
  MediaTile: {
    props: { label: "Video, 0:42", video: true, onPress: noop },
    shows: "Video, 0:42",
  },
  MediaStrip: { props: { children: [video] }, shows: "Video, 0:42" },
  MediaGrid: {
    props: {
      items: [{ id: "1" }],
      keyOf: (item: r<{ id: string }>) => item.id,
      tile: () => video,
    },
    shows: "Video, 0:42",
  },
});

// The reply sheet is titled, as every sheet is (AD1-32): a fixed word, in the middle on iOS and at the leading edge on Android.
const conversation = await kitModule("domain/conversation/index.ts");
const SHEET = {
  maxHeight: 400,
  replied: null,
  suggestions: "Yes",
  ask: "Ask",
  onCollapse: noop,
  collapseLabel: "Hide reply suggestions",
  onLayout: noop,
};

test("the reply sheet has a title, centred on iOS and on the leading edge on Android, which a caller may name but never needs to", () => {
  useThemeKind("ios");
  const ios = draw(conversation.ReplySheet as Component, SHEET);
  const heading = nodes(ios, "Text").find((node) => text(node) === "Reply");
  expect(styleOf(heading!).textAlign).toBe("center");
  useThemeKind("android");
  const android = draw(conversation.ReplySheet as Component, {
    ...SHEET,
    title: "Answer",
  });
  const named = nodes(android, "Text").find((node) => text(node) === "Answer");
  expect(styleOf(named!).textAlign).toBe("left");
});
