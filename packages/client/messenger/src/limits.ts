// A chat list page is about two screens of rows. A change re-reads the top at
// NATIVE_PAGE_MAX, which leaves room above the next page for chats that moved up.
export const CHAT_PAGE = 50;
// One change event costs at most this many native reads per list or timeline;
// past it, the cached list is cut back to what was read and the rest is read
// again on scroll.
export const CHANGE_READS_MAX = 3;
