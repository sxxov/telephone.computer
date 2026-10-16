# Mock-up v3: the owner's second review (overrides SPEC2.md and SPEC.md)

Read SPEC.md (product, sample content, `.dc.html` format rules), then SPEC2.md, then this file. Later files win.

The global rules still hold:
- No small all-caps text.
- Platform surfaces only: Liquid Glass on iOS, M3 tonal surfaces on Android. No white boxes with borders.
- "Workspace", never "group", for paid groups.
- "Link a chat app" wording.
- No emoji: draw a sparkle as an inline SVG glyph.
- Data-props editors use `"editor"`, never `"type"`.

## Global
- **Floating bottom actions (iOS 26+, and Android too).** A primary action such as Continue never sits in an edge-to-edge bar.
  - It sits in a floating rounded glass surface, inset 16px from the sides and above the bottom inset, radius 28.
  - Inside it, a full-width tint capsule button.
  - On Android, a floating M3 surface-container-high card with radius 28 and a filled button.
- **Close buttons on iOS 26** are a glass circle with an X glyph, never a "Cancel" text button, in sheets and modal flows.
- **Icons:** use simple SF Symbols-like stroke glyphs.
  - search: magnifying glass;
  - clear: a filled circle with an x;
  - sort: three lines of decreasing width;
  - "put into composer": an arrow curving up-left into a line, i.e. "insert";
  - memory: sparkle.
  - Never use a download arrow for "put into composer".

## Main (Main.dc.html)
- **The carousel tabs become small, same-size text tabs, like the Android tab row:**
  - every tab 17px semibold;
  - selected: label colour, with a 3px rounded tint indicator under it;
  - unselected: secondary label.
- **Unread counts** are badges at the tab's top-right: a small tint circle with white 11px semibold numerals, min 16px. Never a loose number beside the text.
- **No padding or background box around the carousel row.** It sits flush at the 20px screen margin and scrolls horizontally edge to edge.
- **"Add workspace" moves to the end of the carousel:**
  - after the last tab, a 32px glass circle with a plus glyph, `aria-label` "New workspace", linking to `NewWorkspace0.dc.html`;
  - remove the New workspace button from the top right, which now holds only Compose;
  - the avatar stays top left (→ Settings).
- The rest stays as v2: All · Family · Work switching through state, search capsule → Search.

## Android (AndroidChats.dc.html)
- **Remove the list dividers** (the owner found the half-width line odd). M3 lists separate rows by spacing.
- Match the iOS change: badges at the tab's top-right, and the add-workspace icon button at the end of the tab row instead of the top bar.

## Conversation (Conversation.dc.html)
- **The inline suggestion card** uses exactly a message's max width (78%) and sits on the same side as the user's outgoing messages: the right edge aligned with outgoing bubbles.
- The "put into composer" glyph on the first suggestion is the insert arrow, not a download arrow.
- **The top-right kebab becomes a search glyph** that links to `ChatSearch.dc.html`, chat-local search with the same UI.
- **Memory indicators:** an incoming message that memories were drawn from gets a sparkle glyph just outside the bubble, at the bottom trailing side, in tint at 70% opacity:
  - one sparkle for one memory;
  - two stacked or overlapping sparkles for several.
  - Tapping it links to `Sources.dc.html`.
  - Show two sparkles on Wei Jie's "Can someone pick up Ah Ma from the clinic at 11?" and one on Mum's "Lunch at 12, bring the durian".
- **Tapping the title chip** (the avatar plus "Tan family · 6 members") links to `ChatSettings.dc.html`.
- **Long-pressing a message** is shown on `LongPress.dc.html`. Make Wei Jie's message bubble a link there too, so the flow can be reached in Play.

## Reply (Suggestions.dc.html), expanded
- **No blur or dim on the timeline.** This is not a long-press. The timeline stays fully visible behind.
- **The sheet has a max height of 55% of the screen.**
  - The selected message (Wei Jie's bubble) sits just above the sheet's top edge, as if it animated up there.
  - The sheet's content scrolls inside the sheet; show a scroll indicator and let content run under the bottom fade.
- Remove the caption "Only replies sent with WhatsApp's reply link show here."
- **Memory sources under a suggestion:** when a suggested reply draws on memories, a line of small source chips sits under its text, in the same style as the inline card's "Suggested" label: a sparkle glyph and caption text such as "From 2 memories · Family". Tapping the chips links to `Sources.dc.html`.
  - Give suggestion 1 "From 2 memories" and suggestion 3 "From 1 memory".
- Keep the "Daniel already replied" row, the refine wand and composer filling.
- The `collapsed` tweak moves to its own artboard (below).

## Reply collapsed (SuggestionsCollapsed.dc.html, new)
- The same conversation, scrolled. The reply sheet has collapsed into a compact glass strip above the composer:
  - a reply bar;
  - a one-line clone of Wei Jie's message;
  - a small "3 suggestions" capsule with the sparkle;
  - a chevron-up.
- The composer below shows the reply context.
- Tapping the strip links to `Suggestions.dc.html`.

## Long-press (LongPress.dc.html, new)
- **The real long-press**, so blur IS right here: the timeline blurs and dims, and the pressed bubble (Wei Jie's) lifts slightly enlarged.
- Above the bubble: a glass reaction row of 6 common reactions, drawn as simple glyphs, not emoji.
- Below the bubble, a glass action menu, one row each with a glyph: Reply, Forward, Copy, Message info, **Remember this** (sparkle glyph, tint), Delete for me (destructive).
- **Under the menu, an "In memories" glass section** listing the 2 memories drawn from this message, each one line with an owner chip and a chevron, linking to `Sources.dc.html`.
- "Remember this" is a new feature: the user asks the app to make a memory from this message. Tapping it shows an inline confirmation through state: "Saved to Family memories" with an Undo text button.

## Chat settings (ChatSettings.dc.html, new)
- Opened from the conversation's title chip. Glass back button → Conversation.
- **Header:**
  - the group avatar, 96px;
  - "Tan family", WhatsApp badge, "6 members";
  - a row of glass circle action buttons with labels underneath: Search (→ ChatSearch), Mute, and Memories (→ ChatSearch).
- **Inset grouped lists, no borders:**
  1. **Memories** (sparkle, value "12", chevron → `ChatSearch.dc.html`, which opens on its Memories tab); **Clear all memories** (destructive text).
  2. **Workspace** (value "Family", chevron); **Remove from workspace** (destructive), with the caption "Memories from this chat stop being shared with Family members."
  3. **Notifications** (value "On"); **Mute**.
  4. Members: 6 rows with avatar, name and role ("Admin" for Mum), plus "View all".
- No all-caps headers. Sentence-case section headers are fine.

## Chat search (ChatSearch.dc.html, new)
- The Search sheet scoped to one chat. The field holds a non-removable scope token "Tan family" before the query "clinic".
- Scope tabs (All, Messages, Memories) and the sort icon behave as in Search.
- Results are only from that chat: 2 messages and 3 memories.
- Close X → Conversation.

## Search (Search.dc.html) and Sources (Sources.dc.html)
- **Scope tabs:** no background or segmented box. Plain text buttons, the selected one in tint and semibold, the others secondary, with a 3px tint indicator under the selected one, the same pattern as Main's tabs.
- **Sort is an icon only:**
  - the sort glyph in a 36px glass circle, right-aligned on the scope row;
  - tapping it opens a native-style glass pull-down menu (state) with Relevance, Newest first and Oldest first, with a checkmark;
  - no text label on the button.
- Close is a glass X circle at the top right (no "Cancel").
- **Search field icons:** a magnifying glass at the left; a filled circle-x clear button at the right, only when there is text.
- Add 8–12px more vertical space above and below the "Recent searches" section and between its rows.
- **Sources:**
  - add a destructive **"Delete this memory"** action at the bottom, as a glass row with a trash glyph;
  - tapping it shows a native-style glass confirmation (state): "Delete this memory? It will no longer be used for suggestions." with Delete and Cancel;
  - only for the user's own memory: hidden when the `shared` tweak is on.

## New workspace flow
- **`NewWorkspace0.dc.html` (new), the welcome:**
  - a friendly intro: a large illustration built from simple shapes and glyphs (overlapping chat bubbles and a sparkle), title "Create a workspace", and 3 short benefit rows with glyphs:
    - "Share memories with family or teammates";
    - "Better reply suggestions from what your workspace knows";
    - "Your messages stay on your phone";
  - a floating Continue → `NewWorkspace1.dc.html`; a close X → Main.
- **`NewWorkspace1.dc.html`:**
  - The step title "Choose chats" is plain large text, not in a capsule or anything button-like.
  - Add an **A–Z index**: a slim vertical letter strip at the right edge (A…Z and #, 11px, tint) for jumping through the list.
  - Group the chats under sentence-case letter section headers, sorted by name.
  - Floating rounded Continue.
- **`NewWorkspace2.dc.html` and `NewWorkspace3.dc.html`:** floating rounded Continue. Their back buttons go to the previous step. Step 1 now goes back to step 0.
- **`NewWorkspace4.dc.html`, Subscription:**
  - floating rounded Subscribe;
  - a "See all plans" text button, plus a "Not now" text button at the top right. Both link to `Plans.dc.html` (the owner: show all the plans when the user skips this screen).
- **`Plans.dc.html` (new), All plans:**
  - a native page comparing the plans as glass cards: "Workspace" `[PRICE]/month` and "Workspace Plus" `[PRICE]/month`, plus "Annual" savings as a monthly/yearly toggle (state);
  - each card lists members, memory limits as `[N]`, and suggestion features with check glyphs;
  - the selected card has a tint ring;
  - a floating "Continue with Workspace" button;
  - "Restore purchase" and "Terms" text links at the bottom;
  - back → NewWorkspace4.

## Remove
- **`Connect.dc.html` is removed.** Linking now happens in the first-run flow, and the Settings "Link a chat app" row links to `FTUE04.dc.html`, the link step.

## First-run experience (FTUE01.dc.html … FTUEnn.dc.html, new; as many as needed)
Explore the full first-time user experience. Make it as friendly as possible while looking native (iOS 26 Liquid Glass):
- gently explain what telephone.computer does;
- link the user's chats;
- create their first paid workspace.

Suggested sequence; adjust if a better one exists:
1. **Welcome:** the app name, a warm one-line promise ("All your chats in one place, with a memory that helps you reply"), and Get started. Sign in for existing users.
2. **How it works:** 2–3 short pages with simple shape-and-glyph illustrations:
   - one inbox for WhatsApp, Instagram and Messenger;
   - memories, with citations, that help suggest replies;
   - privacy: "Your messages stay on your phone. Only memories you choose to share leave it."
   - A page indicator.
3. **Create account:** email and password, native fields.
4. **Link your chat apps:** a list of the 3 apps with Link buttons.
5. **WhatsApp linking:** the phone number with a country row; then the pairing code card with numbered steps and a "Waiting for WhatsApp…" state; then a success state.
6. **Instagram or Messenger linking:** one page showing the login hand-off; a native sheet look is fine.
7. **Importing your history:** progress per app with friendly copy, "You can start using the app while this runs". Use the import coverage idea: found, imported.
8. **Notifications permission:** explain why first, then a native-looking system prompt stand-in.
9. **Your first workspace:** an offer to create one, with "Create workspace" (→ `NewWorkspace0.dc.html`) and "Maybe later".
10. **Done:** a celebratory but calm finish, then into Main (→ `Main.dc.html`).

Number the files `FTUE01`, `FTUE02`, … in flow order. Link each to the next, with back where natural. Every primary action is a floating rounded button.
