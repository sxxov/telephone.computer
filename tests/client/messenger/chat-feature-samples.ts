// Sample chat feature values for the native bridge tests (native/chat-features.ts, gallery.ts, members.ts).

const chat = { accountId: "account", conversationId: "club@g.us" };

/** One valid request and response of each chat feature method. */
export function chatFeatureSamples(
  connection: r<object>,
  chatKey: string,
  event: r<object>,
) {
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
