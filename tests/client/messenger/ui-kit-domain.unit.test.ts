import { folderContract, noop } from "./ui-kit.support";

// RFC §7.10: ChatRow; Bubble, the Timeline shell, ConversationHeader, Composer, the inline suggestions,
// MediaViewer; MemoryRow. Each area's screen card (UL-20…UL-22) owns its subfolder.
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
    "Bubble",
    "Composer",
    "ConversationHeader",
    "InlineSuggestions",
    "MediaViewer",
    "Timeline",
  ],
  {
    Bubble: {
      props: { direction: "in", text: "Hello", time: "09:41", sender: "Aisha" },
      shows: "Hello",
    },
    Composer: {
      props: {
        value: "",
        onChange: noop,
        placeholder: "Message",
        onSend: noop,
        sendLabel: "Send",
        onAttach: noop,
      },
      shows: "Message",
    },
    ConversationHeader: {
      props: { title: "Family", subtitle: "WhatsApp", avatar, onPress: noop },
      shows: "Family",
    },
    InlineSuggestions: {
      props: {
        suggestions: [{ key: "a", text: "On my way" }],
        onFill: noop,
        fillLabel: "Use this reply",
      },
      shows: "On my way",
    },
    MediaViewer: {
      props: {
        uri: "file:///photo.jpg",
        accessibilityLabel: "A photo",
        onClose: noop,
      },
      shows: "A photo",
    },
    Timeline: {
      props: {
        items: [{ id: "1", text: "Hello" }],
        keyOf: (item: r<{ id: string }>) => item.id,
        renderItem: (item: r<{ text: string }>) => item.text,
      },
      shows: "Hello",
    },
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
