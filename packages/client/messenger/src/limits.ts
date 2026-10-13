// A chat list page is about two screens of rows. A change re-reads the top at
// NATIVE_PAGE_MAX, which leaves room above the next page for chats that moved up.
export const CHAT_PAGE = 50;
// One change event costs at most this many native reads per list or timeline;
// past it, the cached list is cut back to what was read and the rest is read
// again on scroll.
export const CHANGE_READS_MAX = 3;
// A local filter's members are read this many to a statement. A person adds
// each chat by hand, so one or two pages cover a real filter.
export const LOCAL_FILTER_MEMBER_PAGE = 500;
// The native Meta login sends no event when its step changes (M3 moves it to
// the generated bridge), so a step still in progress is read again after this
// long: quick enough to follow a sign-in, rare enough to cost nothing.
export const META_STEP_REREAD_MS = 500;
// A search reads on by itself until about one screen of results is found, so a
// page cut short by its bounded native read never leaves the screen empty;
// past that, scrolling reads more.
export const SEARCH_SCREEN_ROWS = 20;
