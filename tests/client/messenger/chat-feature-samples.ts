// Sample chat feature values for the native bridge tests (native/chat-features.ts, gallery.ts, members.ts).

const chat = { accountId: "account", conversationId: "club@g.us" };

/** One valid request and response of each chat feature method. */
export function chatFeatureSamples(
  connection: r<object>,
  chatKey: string,
  event: r<object>,
) {
  return {
    ...groupSamples(connection),
    ...messageSamples(connection, chatKey, event),
    ...shelfSamples(connection, chatKey, event),
  };
}

/** The group options and what the chat takes: features, the invite link and leaving. */
function groupSamples(connection: r<object>) {
  return {
    readChatFeatures: {
      request: { ...connection, ...chat },
      response: {
        description: "Sunday lunch plans",
        disappearing: {
          timerMs: 604_800_000,
          options: [86_400_000, 604_800_000],
        },
        encryption: "end_to_end",
        permissions: { role: "admin", editInfo: "admins", send: "members" },
        invite: true,
        leave: true,
        report: false,
        reactions: { allowed: [] },
        deleteForMe: false,
        star: false,
        messageInfo: true,
      },
    },
    readInviteLink: {
      request: { ...connection, ...chat },
      response: { outcome: "done", url: "https://chat.whatsapp.com/Invite" },
    },
    leaveChat: {
      request: { ...connection, ...chat },
      response: { outcome: "unavailable" },
    },
  };
}

/** What the person does to one message. */
function messageSamples(
  connection: r<object>,
  chatKey: string,
  event: r<object>,
) {
  return {
    reactToMessage: {
      request: {
        ...connection,
        ...chat,
        messageId: "message-1",
        partId: "",
        emoji: "❤️",
      },
      response: { outcome: "done" },
    },
    readMessageInfo: {
      request: { ...connection, chatKey, messageId: "message-1" },
      response: {
        kind: "found",
        mine: true,
        sentAt: "2026-10-17T08:00:00.000Z",
        read: {
          total: 2,
          people: [{ userId: "mum", at: "2026-10-17T08:10:00.000Z" }],
        },
        delivered: { total: 0, people: [] },
      },
    },
    starMessage: {
      request: {
        ...connection,
        ...chat,
        messageId: "message-1",
        partId: "",
        starred: true,
      },
      response: { outcome: "done" },
    },
    readStars: {
      request: {
        ...connection,
        chatKey,
        messageIds: ["message-1", "message-2"],
      },
      response: { starred: ["message-1"] },
    },
    readStarred: {
      request: { ...connection, chatKey, beforeSeq: "43", limit: 30 },
      response: { count: 3, events: [event], nextBeforeSeq: "12" },
    },
    readReactions: {
      request: {
        ...connection,
        chatKey,
        messageIds: ["message-1", "message-2"],
      },
      response: {
        messages: [
          {
            messageId: "message-1",
            reactions: [
              { emoji: "👍", count: 2, mine: false },
              { emoji: "❤️", count: 1, mine: true },
            ],
          },
        ],
      },
    },
  };
}

/** A chat's gallery and members. */
function shelfSamples(
  connection: r<object>,
  chatKey: string,
  event: r<object>,
) {
  return {
    readGallery: {
      request: {
        ...connection,
        chatKey,
        tab: "links",
        beforeSeq: "43",
        limit: 60,
      },
      response: {
        counts: { media: 3, links: 1, docs: 0 },
        items: [{ event, links: ["https://example.com/menu"] }],
        nextBeforeSeq: null,
      },
    },
    readMembers: {
      request: { ...connection, chatKey, after: 2, limit: 100 },
      response: {
        total: 3,
        members: [
          { userId: "mum", self: false, admin: true },
          { userId: "account", self: true, admin: false },
        ],
        next: null,
      },
    },
  };
}

/** Requests of the chat feature methods the bridge must refuse. */
export function invalidChatFeatureRequests(
  connection: r<object>,
  chatKey: string,
) {
  return {
    readChatFeatures: [
      { ...connection, accountId: "account" },
      { ...connection, accountId: "", conversationId: "club@g.us" },
    ],
    readInviteLink: [{ ...connection, conversationId: "club@g.us" }],
    leaveChat: [{ ...connection, ...chat, force: true }],
    reactToMessage: [
      { ...connection, ...chat, emoji: "👍" },
      { ...connection, ...chat, messageId: "message-1" },
      { ...connection, ...chat, messageId: "message-1", emoji: "" },
      { ...connection, ...chat, messageId: "message-1", emoji: "x".repeat(33) },
    ],
    readMessageInfo: [
      { ...connection, chatKey },
      { ...connection, chatKey, messageId: "" },
    ],
    starMessage: [
      { ...connection, ...chat, messageId: "message-1" },
      { ...connection, ...chat, messageId: "message-1", starred: "yes" },
    ],
    readStars: [
      { ...connection, chatKey, messageIds: [] },
      { ...connection, chatKey, messageIds: Array(101).fill("m") as string[] },
    ],
    readStarred: [
      { ...connection, chatKey, limit: 0 },
      { ...connection, chatKey, limit: 101 },
      { ...connection, chatKey, beforeSeq: "0", limit: 10 },
    ],
    readReactions: [
      { ...connection, chatKey, messageIds: [] },
      { ...connection, chatKey, messageIds: Array(101).fill("m") as string[] },
    ],
    readGallery: [
      { ...connection, chatKey, tab: "starred", limit: 10 },
      { ...connection, chatKey, tab: "media", limit: 0 },
      { ...connection, chatKey, tab: "media", limit: 101 },
    ],
    readMembers: [
      { ...connection, chatKey, after: -1, limit: 10 },
      { ...connection, chatKey, limit: 101 },
    ],
  };
}
