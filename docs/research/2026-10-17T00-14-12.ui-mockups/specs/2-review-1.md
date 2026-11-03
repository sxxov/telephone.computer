# Mock-up v2: changes from the owner's review (overrides SPEC.md)

Read SPEC.md for the product, the sample content and the `.dc.html` format rules. They all still apply. Everything below OVERRIDES SPEC.md where they differ. The owner left 29 comments on v1; this file is their synthesis. Follow it exactly.

## Product and wording changes (owner decision C125)
- **"Workspaces", never "groups"**, for what v1 called paid groups. In a chat app, "group" means a group chat. Use "workspace" everywhere: titles, buttons, captions, settings.
- **Free local groups are dropped.** Remove "Unread" and "Friends" everywhere. "All" is the only free view; every workspace is paid (Family, Work).
- **"Link a chat app"**, never "Connect a network". "3 apps linked", never "3 networks linked". The chat apps are WhatsApp, Instagram and Messenger.
- **Memories have no screen of their own.** Search is the central triage screen for messages AND memories.

## Banned patterns
- **No small all-caps text anywhere**: no uppercase micro labels, section headers or "ALREADY REPLIED". Use these instead:
  - section headers in sentence case, 17px semibold, primary colour (as iOS 26 Settings and Mail do);
  - an inline label row ("Daniel already replied", with a small reply-link glyph);
  - a list item.
- **No plain white boxes with a hairline border.** Every card, option, list group and sheet uses a platform surface:
  - **iOS:** a Liquid Glass surface (the `.glass` class, or an inset grouped list on the system grouped background with no border);
  - **Android:** an M3 tonal surface (surface-container colours, no border).
- **No sidebar or drawer.** The owner asked whether one is a valid iOS affordance; it is gone.

## Platform-aligned colours (replace v1's palette)
- **iOS system colours:**
  - grouped background `#F2F2F7`;
  - label `#000000`;
  - secondary label `rgba(60,60,67,0.60)`, tertiary `rgba(60,60,67,0.30)` (only for non-essential decoration, never body text);
  - separator `rgba(60,60,67,0.18)`, inset, no outer borders;
  - fill `rgba(120,120,128,0.12)`;
  - the app's tint stays teal `#0B6F78`, used as iOS uses a tint: links, toggles, selected state, the unread badge, outgoing bubbles;
  - destructive `#FF3B30` text on glass.
- **Android (M3, a tonal palette seeded from teal `#0B6F78`):**
  - surface `#F5FAFB`;
  - surface-container-low `#EFF5F6`, surface-container `#E9EFF0`, surface-container-high `#E3E9EA`;
  - primary `#006971`, on-primary `#FFFFFF`;
  - primary-container `#9EF0F8`, on-primary-container `#002023`;
  - secondary-container `#CDE7EA`;
  - on-surface `#171D1E`, on-surface-variant `#3F484A`;
  - outline-variant `#BEC8CA`, for dividers only.
- Network badges keep v1's colours.

## Shapes: concentric corners
- **Message bubbles** from the same sender stack 2px apart, and each corner depends on its neighbour:
  - a corner touching a neighbouring bubble is tight (6px);
  - an outer corner (the top of the first bubble, the bottom of the last) is 18px;
  - a single bubble is 18px with a 6px tail corner.
- **Inner elements** (a photo inside a bubble, a reply quote, a time pill over a photo) are concentric:
  - at a corner shared with the outer bubble, radius = outer radius − inset;
  - elsewhere, radius 6–8px.
  - The owner asked to "tighten corner radii except for the corner which touches an outer corner".
- Glass capsules and sheets keep their v1 radii.

## Navigation: the new Main
- **Carousel title** instead of the large "All Chats" title:
  - a horizontally swipeable row of text tabs at the large-title position: **All · Family · Work**;
  - the selected tab in 34px bold primary, the others 28px semibold in secondary label, each with a small tint unread count after it ("Family 5");
  - it scrolls horizontally like a text-based version of Discord's server bar;
  - tapping or swiping a tab switches the list. Make it work with state: Family shows its 3 chats (Tan family, Mum, Wei Jie Tan), Work shows its 2 (Office — Q4 launch, Hafiz).
- **Top glass buttons:**
  - left: the user's avatar circle, which opens Settings (`Settings.dc.html`);
  - right: two buttons, **New workspace** and Compose. New workspace uses a stacked-rectangles glyph with a small plus (the "rectangle.stack.badge.plus" idea, drawn as inline stroke SVG), not a bare plus. It links to `NewWorkspace1.dc.html`.
- **Search:** a glass search capsule that opens `Search.dc.html` ("Search messages and memories").

## Conversation
- **Title chip, as iMessage does:** the group's avatar (36px circle) sits centred above a small glass capsule holding "Tan family" and "6 members" with the WhatsApp badge. The right button is a kebab (vertical ⋯), not the group's initials again.
- **Inline suggestions, replacing the "Needs reply" pill:**
  - Directly under Wei Jie's "Can someone pick up Ah Ma from the clinic at 11?", an inline suggestion card on a glass surface, aligned with the outgoing side.
  - The card shows the first suggestion in full ("I can pick her up, I'll leave at 10:30") as a tappable row with a small send-to-composer glyph. Tapping it beams the text into the composer (state) and does not send.
  - Below it, the second suggestion is partly visible under a fade gradient. Tapping the faded area selects the message for reply and opens the reply UI (`Suggestions.dc.html`).
  - A tiny sparkle glyph with "Suggested" in caption secondary text, sentence case.
- Keep the composer states from v1 (sending clock, Not sent · Retry, the offline tweak) with the new colours and radii.

## Reply UI (Suggestions.dc.html)
- **No duplicate of the message in the sheet.** The original bubble from the timeline stays where it is, lifted and focused: everything else dims and blurs, and the bubble sits just above the sheet's top edge.
- The inline suggestion card is hidden while this UI is up.
- **The sheet** (iOS Liquid Glass bottom sheet, radius 30) shows:
  1. A row "Daniel already replied", with a reply-link glyph and Daniel's reply "I'm near there, I can go" in a small quote. Caption: "Only replies sent with WhatsApp's reply link show here." Sentence case, no all-caps.
  2. The 3 suggestions as glass option rows (a platform surface, no borders). Tapping one fills the composer (state) and closes the sheet back to the conversation state. Never auto-send.
  3. A wand row "Refine with a prompt…" that expands into an input with a "Refine" button (state).
- **Collapsed state**, a tweak `collapsed` (boolean) that is also toggled by scrolling the dimmed background (an onScroll handler sets state):
  - the sheet collapses into a compact strip above the composer: a one-line clone of Wei Jie's message with a reply bar and a small "3 suggestions" capsule;
  - tapping the strip expands the sheet again.

## Search (Search.dc.html), the central triage screen
- **A sheet paired with the search bar:** Main is dimmed behind, and a Liquid Glass sheet rises from the bottom almost to the top (y≈60). Its top holds the focused search field (the Main search capsule morphed into the sheet), with a Cancel text button linking back to Main.
- **Scope tabs** as a glass segmented control: All, Messages, Memories (state).
- **A sort control** right-aligned on the same row, as a glass capsule button "Relevance ⌄". It opens an inline menu (state) with Relevance, Newest first, Oldest first and a checkmark, and changes the label.
- **Sections** with sentence-case headers: "Messages on this phone", "Memories".
  - Messages show 3 results, then a list item **"View all messages…"** with a chevron.
  - Memories show 2 results, then **"View all memories…"** with a chevron.
  - Tapping a View all switches the scope tab to that type (state), and the list shows more of that type.
- With the query empty (a tweak `empty`, boolean), show recent searches as list items and the newest memories. View all then just shows all of them.
- **Memory results:**
  - the memory text;
  - an owner chip ("Yours" or "Shared by Mei");
  - the source chips (badge, chat, date);
  - the workspace name;
  - a "2 sources" button that links to `Sources.dc.html`.
  - A superseded memory shows struck through with "Replaced by …".

## Sources (Sources.dc.html, new)
- The sources sheet for one memory, over the dimmed Search.
- Its top: the memory text and its owner chip, then "Cited from 2 messages".
- Each source is a glass row:
  - chat avatar, chat name, network badge, sender and date;
  - for the user's own memory, a one-line snippet of the cited message and an "Open in chat" link;
  - for a memory shared by Mei, no snippet and the text "Mei's message — only Mei can open it".
- One source shows "Deleted from the phone", with an info glyph, in secondary text.
- A close button links back to Search.

## New workspace: a step-by-step flow, like WhatsApp's new group flow
Four artboards, each a full screen with a glass back button, a step title and a bottom action bar with a full-width tint "Continue" capsule button (44px+). The v1 bottom summary section is removed.
1. **`NewWorkspace1.dc.html` "Choose chats":**
   - a search field clearly labelled "Search chats" inside the list area, not at the top where it looks like a name field;
   - a "Select all chats" row, with the caption "Includes chats you link later";
   - the chat list with round checkboxes (state);
   - a horizontal strip of selected-chat avatars above the list, as WhatsApp shows;
   - Continue → 2.
2. **`NewWorkspace2.dc.html` "Workspace details":**
   - a large round icon picker (camera glyph) and a name field with a visible label, "Workspace name";
   - an explanation card on glass: "Memories from the chats you add are shared with the members you invite. Raw messages never leave your phone.";
   - Continue → 3.
3. **`NewWorkspace3.dc.html` "Invite members":**
   - a "Share invite link" row and an "Invite by email" field;
   - contacts suggested from the linked apps, each with an Invite toggle;
   - "Skip for now" as a secondary text button;
   - Continue → 4.
4. **`NewWorkspace4.dc.html` "Subscription":**
   - a subscription page design: the workspace name and icon at the top, and a plan card on glass, "Workspace", `[PRICE] / month`;
   - a feature list with check glyphs: shared memories across members, reply suggestions from shared memories, up to `[N]` members, 30-day recovery if you cancel;
   - billing fine print: "Billed to you as the workspace owner through the App Store. Cancel anytime.";
   - a large tint "Subscribe" button, and a "Restore purchase" text button;
   - a link back to Main after subscribing.

## Settings and Link a chat app
- **Settings:**
  - the "This device" chip moves under the row title, as a small tint chip on the subtitle line of "This phone (Pixel 8)";
  - the "Groups" section becomes "Workspaces";
  - "Connect a network" becomes "Link a chat app";
  - inset grouped lists on the system grouped background with no borders;
  - sentence-case section headers.
- **Connect.dc.html "Link a chat app":** make the whole page look native.
  - An iOS large title "Link a chat app", then an inset grouped list with one row per app: its icon, name and status ("Linked" in secondary, or a tint "Link" text button).
  - Step 2: a native-style form row "Phone number", with a country code row ("Malaysia +60").
  - Step 3: the pairing code in a native glass card, then numbered instructions as a plain inset list.
  - Native buttons: a full-width tint capsule at the bottom for the primary action.
  - No custom-styled cards.

## Android (AndroidChats.dc.html)
- The same layout as the new iOS Main, built from M3 / Material You components with the Android colours above:
  - a top app bar with the avatar icon button left and the New workspace and Compose icon buttons right;
  - the carousel title as an M3 scrollable tab row of text tabs with badge counts (All, Family, Work), at the large position;
  - an M3 search bar (56px, surface-container-high, fully rounded);
  - M3 list items;
  - no FAB, so the layout matches iOS;
  - no glass on Android.
- Load Roboto Flex through a Google Fonts css2 link.
