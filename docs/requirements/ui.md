# Final UI requirements

Approved by the owner on 2026-10-17 as mock-up v5 ([C127](decisions.md)). Canvas: https://claude.ai/artifact/5c3kpDTXB33HvHbRNtXcze. The screens are in `docs/requirements/ui-mockup/screens/`. The screen files are the layout source of truth; this file holds the rules. Where a screen and a rule disagree, this file wins. The owner's answers of 2026-10-17 on the open points are written in as rules ([C128](decisions.md)).

## 1. Platform and look

### 1.1 Platforms

- iOS 26 and later use Liquid Glass for floating controls, sheets, popovers and the composer.
- Android phones use Material 3 with a teal tonal palette. Android has no glass.
- Every screen has an Android version built from the shared primitives (section 3.12).
- The UI is in English only. Chat content can be English, Malay or Chinese.
- There is no bottom tab bar, no calls, and no voice or mic input.
- The status bar inset is 54px and the home indicator inset is 34px. Both are background only.

### 1.2 Colours

iOS:

| Role | Value | Use |
| --- | --- | --- |
| Chat list background | #FFFFFF | The full-width chat list |
| Grouped background | #F2F2F7 | Every other screen |
| Label | #000000 | Titles, row titles, body text |
| Secondary label | rgba(60,60,67,0.60) | Previews, captions, menu section titles |
| Tertiary label | rgba(60,60,67,0.30) | Decoration only, never meaning |
| Separator | rgba(60,60,67,0.18) | Inset hairlines inside lists |
| Fill | rgba(120,120,128,0.12) | Search capsule, disabled buttons |
| Tint | #0B6F78 | Links, toggles, selected tab, unread badges, outgoing bubbles, primary buttons |
| Tint fill | #DDF0F1 | Quote boxes and other tinted fills |
| Destructive | #FF3B30 | Destructive text on glass |
| Failure | #B42318 | "Not sent · Retry", "Couldn't send", Retry |
| Offline | #9A5B00 | "Waiting for network" |
| Glass | rgba(255,255,255,0.68) | Floating controls and cards |
| Glass sheet | rgba(250,251,252,0.82) | Sheets and popovers |

Android (Material 3, seeded from the same teal):

| Role | Value |
| --- | --- |
| Surface | #F5FAFB (screen background) |
| Surface container low / container / high | #EFF5F6 / #E9EFF0 / #E3E9EA (search bar) |
| Primary / on primary | #006971 / #FFFFFF |
| Primary container / on it | #9EF0F8 / #002023 |
| Secondary container | #CDE7EA |
| On surface / on surface variant | #171D1E / #3F484A |
| Outline variant | #BEC8CA, dividers only |

Both platforms:

- Network badges: WhatsApp #168A4A, Instagram #C1356F, Messenger #0A6CF0.
- Avatar initials are weight 600, dark text on a light fill. Rotate through #E4ECF7/#24456E, #F6E7DC/#7A3E14, #E3F1E6/#1F5A2E, #EFE5F5/#5A2D78, #F5E9E9/#7A2323, #E6EEF0/#21505A.
- Photo placeholders use #D9E0E6.

### 1.3 Type scale

| Style | Size / line | Weight | Used for |
| --- | --- | --- | --- |
| Large title | 34 / 41 | Bold | Screen and first-run titles. Letter-spacing 0.2px |
| Carousel tab | 28 / 34 | Bold | Space tabs on Chats |
| Headline | 22 / 28 | Semibold | Headings in sheets and first-run feature pages |
| Nav title | 17 / 22 | Semibold | Title in a pushed screen's glass capsule |
| Body | 17 / 22 | Regular | Body text and first-run subtitles |
| Section header | 17 / 22 | Semibold | Sentence-case headers on screens |
| Button label | 17 / 22 | Semibold | Primary buttons |
| Row title | 16 / 21 | Semibold | Chat names, memory text |
| Small button | 15 / 20 | Semibold | Link controls and text buttons in lists |
| Row preview | 15 / 20 | Regular | Chat previews |
| Caption | 13 / 18 | Regular, secondary | Captions, footers, menu section titles |
| Micro | 11 / 13 | Semibold | Badge numerals, times inside bubbles |

- No small all-caps labels, anywhere.
- First-run screens use only 34, 22, 17, 15 and 13 point sizes.

### 1.4 Spacing and layout

- Spacing scale: 4, 8, 12, 16, 20, 24, 32.
- Side margins are 16 for lists and 20 for titles, the carousel and first-run pages.
- Top controls are 44px glass circles, 58px from the top. A large title sits 110px from the top, at 20px from the left.
- Chat rows are 76px tall. The avatar is 52px at 16px from the left, and text starts at 80px. Separators are inset to 80px.
- Avatars are 52px in chat rows, 40px in other lists, 36px in the timeline and title chip, and 96px in the chat settings header.
- Touch targets are at least 44px. A 32px visual control keeps a 44px hit area.
- Floating glass controls and the composer sit over scrolled content.
- The reply sheet is at most 55% of the screen height. The search sheet rises to about 60px from the top.
- First-run pages: an optional 44px top bar at 54px from the top (back button left, Skip right). Title 34/41 bold at 120px from the top. Subtitle 17/22 regular, secondary, 12px below the title, at most three lines. A fixed 280px illustration box sits 32px below the subtitle. Lists and forms start 24px below the subtitle when there is no illustration. A page indicator sits 16px above the button.

### 1.5 Shape and corners

- Floating circles are 44px. Capsules are half their height.
- The primary button is 52px tall with a radius of 26. Cards and grouped cells have a radius of 18. Sheets have a radius of 30 on their top corners. Popovers have a radius of 18.
- Message bubbles have outer corners of 18px. A corner that touches a neighbouring bubble from the same sender is 6px. Stacked bubbles sit 2px apart. A single bubble has a 6px tail corner on the sender's side.
- Inner elements are concentric. A photo inside a bubble is inset 3px, and where its corner meets the bubble's outer corner, its radius is the bubble radius minus 3 (15px). Other inner corners are 6 to 8px.
- Android: floating cards use a radius of 28. The search bar is fully rounded at 56px. Filled buttons are fully rounded at 40px.

### 1.6 Surfaces and shadows

- iOS floating surfaces use the glass style: fill rgba(255,255,255,0.68), backdrop blur 24px with saturate 1.8, a 1px edge of rgba(255,255,255,0.7), and an inset top highlight of rgba(255,255,255,0.9). Sheets and popovers use the glass sheet fill with the same edge.
- Grouped lists are inset groups on the grouped background. Cells are white, radius 18, with no borders. Separators are inset from the text.
- No outer shadows anywhere. The build has none on cards, sheets, headers, popovers or glass, including Search and Sources, where the mock still has one. The 2px white rings on avatars and network badges are rings, not shadows.
- No plain white box with a hairline border. One exception: the Google sign-in button keeps a white fill and a 1px hairline, because that is Google's official artwork. It is a button, not a card, option, list or sheet.
- Android uses flat tonal surfaces, with no glass, no shadow and no list divider.

### 1.7 Primary buttons

- On iOS, the primary button is a prominent tinted glass capsule: 52px tall, 16px in from each side, with its bottom edge 42px above the screen bottom (34px inset plus 8px).
- Fill rgba(11,111,120,0.88) with backdrop blur, a 1px light top edge, and a white 17px semibold label. No bar or card sits around it.
- Content scrolls under it. A scroll-edge fade about 90px tall runs from transparent to the page background behind it.
- Each screen has one primary button. A secondary action is a plain glass capsule of the same size, label in tint, stacked 8px above the primary. A top-bar text button can also serve.
- A disabled button uses the fill colour and a tertiary label.
- Close buttons in sheets and modal flows are 44px glass circles showing the Close icon, never "Cancel" text buttons. System-style confirmations keep text buttons such as Cancel and Delete.
- On Android, the primary button is an M3 filled button: #006971, 40px tall, fully rounded, on a flat surface-container area 80px tall, with no shadow.

### 1.8 Icons

- Every icon is a Lucide icon (`lucide-react-native`), on both platforms. Do not use SF Symbols, Material Symbols or hand-drawn SVG icons.
- Stroke width is 1.75 for every icon at every size. Use Lucide's strokeWidth prop and do not change it per icon. Round caps and joins are Lucide's defaults. Icons are 22px in buttons.
- Screens name icons by semantic name, and the table below maps each name to its Lucide icon. Screens never name a Lucide icon directly. Names are Lucide's current names. Check each one against the pinned `lucide-react-native` version when the table is built; a missing name is a build error, not a cue to use another icon set.

| Semantic name | Lucide icon | Used for |
| --- | --- | --- |
| Memory | Sparkles | Memory sparkles, Remember this, memory rows |
| Wand | WandSparkles | Refine with a prompt |
| Search | Search | Search fields and the search button |
| Clear | CircleX | Clear button in a field with text |
| Close | X | Close buttons in sheets and modal flows |
| Back | ChevronLeft | Back buttons |
| Chevron | ChevronRight | Navigation rows and "View all" rows |
| Expand | ChevronUp | Collapsed strip and chevron-up |
| Sort | ArrowDownWideNarrow | Sort button |
| Insert | CornerUpLeft | Put a suggestion into the composer |
| Reply | Reply | Reply actions, the real reply row, the reply context, the collapsed strip |
| Send | ArrowUp | Send button |
| Plus | Plus | Attach button and add actions |
| New Space | LayersPlus | New Space button |
| Compose | SquarePen | Compose button |
| Sending | Clock | Sending state |
| Sent | Check | Sent state, selected rows, linked apps |
| Failed | CircleAlert | Couldn't send state |
| Info | Info | Info buttons, "Deleted from the phone" |
| Lock | Lock | Encryption |
| Delete | Trash2 | Delete this memory |
| Camera | Camera | Space icon picker |
| Copy | Copy | Copy code |
| Forward | Forward | Forward action |
| Notifications | Bell | Notifications row |
| Mute | BellOff | Mute toggle |
| Open in app | ArrowUpRight | Open in app |
| Image | Image | Photo placeholders |
| Reactions | Heart, ThumbsUp, Laugh, Meh, Frown, Zap | Love, Thumbs up, Laugh, Surprised, Sad, Emphasise |

- Network brand badges are not Lucide icons. They stay as small coloured badges: a 16px circle with a white 9px mark. WhatsApp is a chat bubble with a small handset, Instagram a rounded square with a dot, and Messenger a bubble with a zig-zag. Real logos are never drawn.
- Illustrations are built from simple shapes and Lucide icons.
- No emoji anywhere. Reactions are icons too. Icon-only buttons have an aria-label, and decorative icons are aria-hidden.

### 1.9 Contrast and touch

- Text needs a contrast of at least 4.5:1 against its background.
- Do not put secondary or tertiary text on a tinted fill. Use the label colour there.
- Touch targets are at least 44px. Every sheet, popover and menu can be dismissed without choosing an option.

## 2. Wording

- Use "Space" for a paid group in all UI copy: titles, buttons, captions, settings, sheets and popovers. Examples: "New Space", "Your Space", "Spaces", "Remove from Space" ([C128](decisions.md), which replaces the UI wording in [C125](decisions.md)).
- Code, API and the other docs keep "group". This file uses "Space" only for UI strings.
- "Group" stays where it names a WhatsApp group chat: "WhatsApp group", "Group description", "Group permissions", "Exit group" and "Report group". These describe the source chat, not a Space.
- Free groups are gone. "All" is the only free view. There are no "Unread" or "Friends" views ([C125](decisions.md)).
- The action is "Link a chat app", and the count is "3 apps linked". The apps are WhatsApp, Instagram and Messenger. Never "Connect a network".
- Titles use Title Case, taken from the screens' own copy: "Choose Chats", "Space Details", "Importing Chats", "Get a Nudge". Body text, buttons, captions, section headers and dialog questions use sentence case.
- Memory wording: "Memories" is the set. "Remember this" creates one from a message. Owner chips read "Yours" or "Shared by Mei". A superseded memory reads "Replaced by" and the new text. A missing source reads "Deleted from the phone". A memory saved from a chat in a Space confirms "Saved to Family memories". A memory saved from a chat in no Space confirms "Saved to your memories".
- Sign-in is "Continue with Apple" and "Continue with Google". No email field, password field or "Already have an account?" appears anywhere ([C126](decisions.md)). Account deletion asks the user to "Confirm with Apple".
- The privacy line is used as written: "Your messages stay on your phone. Only memories you choose to share leave it."
- Copy is plain and short, with no marketing tone.

## 3. Screens and flows

Each section lists what the screen shows, what each control does, its states, and the screen files that show it. Icon names are the semantic names from section 1.8.

### 3.1 Chats

Screens: `Main.dc.html`. Android is in 3.12.

- Shows: a glass avatar at top left and a glass Compose button at top right. There is no large title. A carousel of text tabs takes its place: All, Family, Work. Below it, a glass search capsule and the chat list, full width on white.
- There is no sidebar and no drawer. Spaces switch through the carousel.
- Tabs are 28px bold. The selected tab is #000 and the others use the secondary label. The row starts at the 20px margin and scrolls sideways to the screen edge.
- Each tab has an unread badge at its top-right: a tint circle, at least 16px, with white 11px semibold numerals. The add button, a 32px glass circle with the Plus icon and aria-label "New Space", sits at the end of the row.
- The search capsule has 16px margins and the fill colour. It shows the Search icon and the placeholder "Search messages and memories".
- Chat row: the avatar is 52px, with the network badge at its bottom-right. The name uses row-title style and the preview uses row-preview style. A group preview starts with the sender's name. The time is a caption at the top-right. The unread badge is a tint pill of at least 22px with white 13px semibold numerals, at the bottom-right.
- When two accounts of one network are linked, the row names the account. The mock does not draw this.
- Controls: the avatar opens Settings (`Settings.dc.html`). Compose has no target in the mock. A tab tap or swipe switches the list. The add button opens `NewWorkspace0.dc.html`. The search capsule opens `Search.dc.html`. A chat row opens `Conversation.dc.html`.
- States: tab selected or not. Each badge is the unread count of the chats in that view. All shows 9 chats, newest first. Family (badge 7) shows Mum, Tan family and Wei Jie Tan. Work (badge 1) shows Office — Q4 launch and Hafiz.

### 3.2 Conversation

Screens: `Conversation.dc.html`. Related: `ChatSearch.dc.html`, `ChatSettings.dc.html`, `LongPress.dc.html`, `Suggestions.dc.html`, `SuggestionsCollapsed.dc.html`, `Sources.dc.html`.

- Header: a glass back button (44px, Back icon) goes to Chats. A centred title chip shows the 36px group avatar above a glass capsule with the chat name, "6 members" and the network badge. Tapping the chip opens Chat settings. A glass search button (Search icon) at top right opens Search in chat. There is no kebab menu.
- Timeline: a date separator ("Today"). Incoming bubbles are white with no border. Outgoing bubbles are #0B6F78 with white text, on the right. Bubbles are at most 78% of the screen wide, with padding 9px 13px. Time and status sit inside the bubble, bottom-right, at 11px.
- In a group, the sender's name sits above the first incoming bubble of a run, at 13px semibold in the sender's tint, with the 36px avatar beside the run.
- A reply quote has a 3px accent bar and a tint-fill box with the quoted sender and a line of text.
- Photo: fills the message width (about 300px) with a 3px inset and a 4:3 frame on #D9E0E6, with the Image icon. The time sits in a small translucent dark pill at the bottom-right.
- Memory sparkle: the Memory icon, inside the bubble at the top-right, on the sender-name line, or in the bubble's top-right corner when there is no name line. Nothing sits outside the bubble. One sparkle means one memory and two overlapping sparkles mean several. It is 14px, tint at 70% opacity. Wei Jie's "Can someone pick up Ah Ma from the clinic at 11?" shows two. Mum's "Lunch at 12, bring the durian" shows one.
- Memory popover: tapping a sparkle opens an Apple-style popover anchored on the sparkle, with its arrow pointing at it. It scales in from the arrow, as the iOS popover does. On Android the same content opens in an M3 popup anchored on the sparkle. Tapping outside it closes it.
  - One memory: the memory text and its owner chip. Tapping the memory opens `Sources.dc.html` for it.
  - Several memories: the first in full, with the second fading out under a gradient. Below them is a "View all message memories…" row with the Chevron icon, which opens `Sources.dc.html`. Tapping a memory opens its sources.
  - The mock has no popover screen. This section sets the behaviour.
- Inline suggestion card: shown under an incoming message that needs a reply. It replaces the "Needs reply" pill. It is a glass surface, 78% wide, starting after the 36px avatar column, so it lines up with the incoming bubbles.
  - When the message has a real reply, meaning an explicit reply link from the connector, the card opens with a "Daniel already replied" row and its quote, as the reply sheet does. The row uses the Reply icon.
  - Then comes a "Suggested" caption with the Memory icon, the first suggestion in full as a tappable row with the Insert icon, and the second suggestion partly visible under a fade.
  - Tapping the first suggestion puts its text in the composer and does not send. Tapping the faded area opens the reply sheet.
  - The card is hidden while the reply sheet is open.
- Composer: a floating glass capsule above the 34px inset. From left to right: an attach button (Plus icon, aria-label "Attach"), the text field (placeholder "Message"), a refine button (Wand icon, aria-label "Refine with a prompt"), and send (Send icon). Send is disabled until the field has text. Sending is always an explicit tap. There is no mic.
- Send states for an outgoing message:
  - Sending: the Sending icon in the bubble.
  - Sent: the Sent icon in the bubble.
  - Not sent · Retry: red #B42318 text under the bubble, with a Retry button. This state is retryable.
  - Couldn't send: the Failed icon in red, with the text "Couldn't send" in red, and no Retry button. This state is permanent.
  - Waiting for network: "Waiting for network · 1 queued" in #9A5B00, in the composer area.
- Reply context: while the user replies, the composer shows a reply bar with the Reply icon above the field, such as "Reply to Wei Jie".
- Controls: the title chip goes to Chat settings. The search button goes to Chat search. A sparkle opens the memory popover. A long-press on a bubble opens `LongPress.dc.html`. The mock links Wei Jie's bubble.
- States: send states; with and without the suggestion card; with and without a real reply; reply sheet open; offline.

### 3.3 Long-press menu

Screens: `LongPress.dc.html`.

- Shows: the timeline blurred and dimmed. The pressed bubble lifts and grows slightly. A glass reaction row sits above it with six reactions: Love, Thumbs up, Laugh, Surprised, Sad and Emphasise. A glass action menu sits below the bubble, and a separate "Memories" group sits under that.
- Action rows, each with its icon: Reply, Forward, Copy, Message info, Remember this (Memory icon, tint), and Delete for me (destructive, #FF3B30).
- The Memories group is a separate glass group, 8px below the menu. Its title is "Memories" at 13px in the secondary label. Each row has one line of memory text, an owner chip and the Chevron icon.
- Controls:
  - Reply opens `Suggestions.dc.html`.
  - Remember this queues a memory from this message and shows the inline confirmation: "Saved to Family memories" for a chat in a Space, or "Saved to your memories" for a chat in no Space. Undo cancels the new memory and returns the row to "Remember this".
  - A memory row opens `Sources.dc.html`.
  - Tapping outside the menu returns to the conversation.
  - Forward, Copy, Message info and Delete for me are listed but not drawn beyond their rows.
- States: default; saved, with the Undo confirmation. The mock lists two memories for Wei Jie's message.
- The blur and dim appear only here, not on the reply sheet.

### 3.4 Reply sheet and collapsed strip

Screens: `Suggestions.dc.html` (expanded) and `SuggestionsCollapsed.dc.html` (collapsed).

- Expanded: no blur and no dim. The timeline stays fully visible. The selected bubble, Wei Jie's, sits just above the sheet's top edge.
- The sheet is glass with a radius of 30 on its top corners and a maximum height of 55% of the screen. Its content scrolls inside it, with a scroll indicator, and runs under a bottom fade.
- Sheet content, top to bottom:
  1. A real reply row, shown first when one exists: the Reply icon, "Daniel already replied", and Daniel's reply in a small quote, "I'm near there, I can go". There is no caption.
  2. A section header, "Suggested replies".
  3. Three glass option rows:
     - "I can pick her up, I'll leave at 10:30", with the line "From 2 memories · Family".
     - "Can't make 11, can someone else go? I can do 12:30", with no memory line.
     - "Which clinic ah? Send me the location", with the line "From 1 memory".
     Each memory line has the Memory icon and a caption, and opens `Sources.dc.html`.
  4. A refine row with the Wand icon and "Refine with a prompt…". It opens a "Refine prompt" field with a "Refine" button.
- Controls:
  - Tapping a suggestion fills the composer and closes the sheet back to the conversation. It never sends.
  - Refine asks for new suggestions from the prompt. The mock changes state only.
  - Scrolling the timeline collapses the sheet into the strip. Tapping the strip expands it again.
  - Swiping the sheet down dismisses it. The mock does not draw this.
- Collapsed strip: a glass strip above the composer, with the Reply icon at the left, the message clone (up to two lines, then an ellipsis), a capsule holding the Memory icon and the number "3" only, and the Expand icon (ChevronUp) at the right. Tapping the strip expands the sheet. The composer below shows the reply context.
- States: expanded or collapsed; refine open or closed; a suggestion picked, with the composer filled.

### 3.5 Chat settings

Screens: `ChatSettings.dc.html`.

- Header: a glass back button (Back icon) goes to Conversation. A 96px group avatar, "Tan family", the WhatsApp badge, and "6 members".
- Action row: Search, Mute and Open in app, as three glass circles with labels underneath.
  - Search (Search icon) opens Chat search (`ChatSearch.dc.html`).
  - Mute (Mute icon) toggles notifications for the chat. The label reads "Unmute" when muted, and the icon becomes Notifications.
  - Open in app (Open in app icon) opens the chat in WhatsApp. It appears only where the connector supports it. Without support, the row holds Search and Mute.
- Lists are inset grouped lists with no borders and sentence-case headers at 17px semibold. In order:
  - Group info: Group description, with an edit chevron. Media, links and docs, with the value 248, shown under a strip of four square photo tiles with concentric corners. Starred messages, with the value 3.
  - Memories: the Memory icon, the value 12, and the Chevron icon. It opens Chat search on its Memories scope. Clear all memories is destructive. Its confirmation reads "Clear all memories?" and "The 12 memories from Tan family will no longer be used for suggestions." (Cancel, Clear). Clearing invalidates every memory that cites this chat, not only memories drawn from it. This is the same rule as deleting a source.
  - Space: the value "Family" and the Chevron icon. Remove from Space is destructive, with the caption "Memories from this chat stop being shared with Family members." Its confirmation is "Remove from Space?" (Cancel, Remove).
  - Notifications: the value "On" or "Muted", and a Mute toggle.
  - Group settings: Disappearing messages ("Off"); Encryption ("Messages are end-to-end encrypted", with the Lock icon); Group permissions ("Only admins can change this. Mum is an admin.", greyed for a member); Invite via link, which appears only where the connector supports it.
  - Members: six rows with a 40px avatar, name and role ("Admin" for Mum, "Member" for the others), then "View all".
  - Exit group, destructive, only where the connector supports it. Its confirmation is "Exit Tan family?" and "You will leave this group on WhatsApp and stop receiving its messages." (Cancel, Exit). The result reads "You left this group".
  - Report group, destructive, only where the connector supports it. Its confirmation is "Report this group?" and "The report goes to WhatsApp. Nobody in the group is told." (Cancel, Report). The result reads "Report sent to WhatsApp".
- A caption at the end reads "Options follow what WhatsApp supports for this chat."
- States: muted or not; the memory count; each confirmation; left the group; report sent; opening in WhatsApp.

### 3.6 Search

Screens: `Search.dc.html`.

- Shows: a glass sheet rising to about 60px from the top, over the dimmed chat list. The search field is the Chats capsule, morphed into the sheet's top row. A glass circle with the Close icon sits at the top right, and the scope tabs, sort button and sections sit below.
- Field: the Search icon at the left, the placeholder "Search messages and memories", and the Clear icon only when the field has text.
- Scope tabs: All, Messages, Memories. Plain text buttons with no box. The selected tab is tint and semibold with a 3px tint bar under it. The others use the secondary label.
- Sort: a 36px glass circle with the Sort icon and no label, right-aligned on the scope row. It opens a glass pull-down menu: Relevance, Newest first, Oldest first. The Check icon marks the choice.
- Empty query: a "Recent searches" section (clinic, satay, Court 3, Deck v3, rent reminder), with 8 to 12px more space above and below and between rows, then "View all recent searches…". Then "Memories", captioned "Newest memories".
- Query, All scope:
  - "Messages on this phone": three results, each with the avatar, chat name, time and a one-line snippet. Tapping one opens Conversation. "View all messages…" switches the scope to Messages.
  - "Memories": two results. "View all memories…" switches the scope to Memories.
- Memory row: the memory text; an owner chip ("Yours" or "Shared by Mei"); a source line with the network badge, chat name and date ("Tan family · 12 Oct"); the Space name ("Family Space"); and a "2 sources" button that opens `Sources.dc.html`. A superseded memory is struck through, with "Replaced by" and the new text below it.
- Footer note: "Shared memories never include other members' messages."
- States: scope; sort menu open; empty query; query; superseded memory.

### 3.7 Search in one chat

Screens: `ChatSearch.dc.html`.

- The same sheet as Search, scoped to one chat. The field holds a non-removable scope token, "Tan family", before the query "clinic".
- Scope tabs and sort behave as in Search. Results come only from that chat: two messages and three memories.
- Entry points: the search button in Conversation, the Search action in Chat settings, and the Memories row in Chat settings, which opens on the Memories scope.
- Controls: the Close icon and message results go to Conversation. A memory row or "2 sources" goes to Sources.

### 3.8 Memory sources

Screens: `Sources.dc.html`.

- Shows: a glass sheet over the dimmed Search, with a glass circle showing the Close icon at the top right that goes back to Search.
- Top block: the memory text, its owner chip, the Space and date ("Family Space · 12 Oct"), and "Cited from 2 messages".
- Source rows, each a glass row with the chat avatar, chat name, network badge, sender and date:
  - Own memory: a one-line quoted snippet of the cited message, and an "Open in chat" link to Conversation.
  - Shared memory (Mei's): no snippet. The text reads "Mei's message — only Mei can open it".
  - Missing source: "Deleted from the phone", with the Info icon, in secondary text.
- Footer: "Message text stays on the phone it was sent from. Only the memory is shared."
- Delete this memory: shown only for the user's own memory. A glass row with the Delete icon and destructive text. It opens a confirmation, "Delete this memory?" with "It will no longer be used for suggestions." (Cancel, Delete). The result reads "Memory deleted", with "Back to search".
- Deleting a source invalidates every memory that cites that source, and only those.
- States: own or shared; a source deleted; confirming; deleted.

### 3.9 New Space and all plans

Screens: `NewWorkspace0.dc.html` to `NewWorkspace4.dc.html`, and `Plans.dc.html`.

- Steps 1 to 4 share these rules: a glass back button (Back icon, 44px) goes to the previous step, a "Step n of 4" caption sits under the title, and the title is plain large text, not a capsule. Each step has the floating primary Continue (section 1.7).
- Step 0, "Create a Space": a glass circle with the Close icon goes to Chats. An illustration built from overlapping chat bubbles and a Memory icon. Three benefit rows: "Share memories with family or teammates", "Better reply suggestions from what your Space knows", and "Your messages stay on your phone". Continue goes to step 1.
- Step 1, "Choose Chats":
  - A field labelled "Search chats" sits at the top of the list area, not in the header.
  - A strip of selected avatars sits above the list. Tapping one removes that chat.
  - A "Select all chats" row with the caption "Includes chats you link later". Select all includes chats linked later.
  - Rows have round checkboxes, and each row's subtitle gives its source and type ("WhatsApp group", "Instagram").
  - Rows are sorted by name under sentence-case letter headers. An A–Z index (A to Z and #, 11px, tint) runs down the right edge.
  - Continue is disabled until one chat is picked. The text reads "No chats selected yet. Pick at least one to continue." An empty search reads "No chats match your search."
- Step 2, "Space Details":
  - A large round icon picker with the Camera icon ("Add icon" and "Remove icon"). With no icon, the circle shows the first letter of the name.
  - A field labelled "Space name", with the helper "Members see this name. You can change it any time."
  - A glass card: "Memories from the chats you add are shared with the members you invite. Raw messages never leave your phone."
- Step 3, "Invite Members":
  - "Skip" is a text button at the top right and goes to step 4.
  - A "Share invite link" row with the caption "Anyone with the link can ask to join". Its state reads "Ready to share once your Space is made". An "Invite by email" field.
  - A section headed "Suggested from your chats", with the caption "People you have chatted with recently on your linked chat apps. Don't see your contact?" An Info button (44px hit area) toggles a glass note: "Only people you've messaged on WhatsApp, Instagram or Messenger appear here. You can also invite anyone by email or with the invite link."
  - Each person has an avatar, a name, "From WhatsApp" (or Instagram or Messenger) and an Invite button, which shows "Invited" when pressed.
- Step 4, "Your Space":
  - A header with the Space icon, its name ("Family") and "Your new Space · 3 chats".
  - A plan card on glass: "Space", "[PRICE] / month", with features marked by the Check icon: shared memories across members; reply suggestions from shared memories; up to [N] members; 30-day recovery if you cancel.
  - Fine print: "Billed to you as the Space owner through the App Store. Cancel anytime."
  - "Not now" (top right) and "See all plans" are text buttons that go to All Plans.
  - Subscribe is the primary button. After a successful subscription it goes to Chats.
  - "Restore purchase" is a text button. Its result reads "No earlier purchase found for this Apple Account."
- All Plans (`Plans.dc.html`):
  - A segmented control, "Monthly" or "Yearly · Save [X]%". It is state only.
  - Two glass cards, "Space" and "Space Plus", each with [PRICE] per period. Each lists up to [N] members, up to [N] memories and suggestions from shared memories. Space Plus adds "Refine any suggestion with a prompt". The selected card has a tint ring.
  - A floating primary button reads "Continue with" and the plan name. "Restore purchase" sits above it as a plain text button. "Terms of Service" and "Privacy Policy" sit at the very bottom of the scrolling content.
  - Back goes to step 4. Continue goes to Chats.
- States: step validity; plan selected; period; restore result.

### 3.10 Settings

Screens: `Settings.dc.html`.

- Header: a glass back button (Back icon) goes to Chats. Profile row: the avatar, "Aisha Rahman", and "Signed in with Apple". There is no email.
- Sections, headed in sentence case at 17px semibold: Chat apps, Devices, Notifications, Spaces, Storage and Privacy. Lists are grouped, with no borders.
- Chat apps: WhatsApp, Instagram and Messenger, each "Linked". A "Link a chat app" row goes to `FTUE04.dc.html`. The caption reads "3 apps linked. Your logins stay on this phone."
- Devices: "This phone (Pixel 8)", with a small tint chip "This device" under the title. "iPhone 17", with "Last active 2h ago" and a Revoke button. Revoke asks "Revoke iPhone 17?" and "It will be signed out of your account." (Cancel, Revoke). The result reads "Signed out".
- Notifications:
  - A toggle, "Show sender and message preview", with the caption "Applies to this phone only. Your lock-screen settings still apply." The setting is per device and is not synced ([C123](decisions.md)).
  - Rule from [C123](decisions.md): while the app is open, a new message in another chat posts a normal notification with sound and vibration. The chat on screen stays quiet.
  - "Muted chats", with the value 2.
- Spaces: "Family" (Owner · 4 members) and "Work" (Member · 6 members), with the caption "Leaving a Space removes its shared memories from this phone." The Space detail screen is not drawn.
- Storage: "Cached photos and media", 84 MB, with a Clear button that sets it to 0 MB.
- Privacy: "Delete account" is destructive. Its sheet reads "Delete account?" and "Your account and the memories you own will be erased. This can't be undone.", with "Confirm with Apple" and Cancel. There is no password step ([C126](decisions.md)). The result reads "Account deleted", with the line "Deleting your account erases your memories and Space data. Your chats stay in WhatsApp, Instagram and Messenger."
- States: notifications on or off; devices revoked; account deletion.

### 3.11 First run

Screens: `FTUE01.dc.html` to `FTUE11.dc.html`, including the link sub-screens FTUE05b to FTUE05e.

| File | Screen | Goes to |
| --- | --- | --- |
| FTUE01 | All Your Chats | FTUE02 (either button) |
| FTUE02 | How It Works, three pages | FTUE03 (Skip, or Continue on the last page) |
| FTUE03 | About You | FTUE04 |
| FTUE04 | Link Your Chat Apps | FTUE05 (WhatsApp), FTUE06 (Instagram), FTUE07 (Messenger), FTUE08 (Continue) |
| FTUE05 | Link WhatsApp, number | FTUE05b |
| FTUE05b | Before You Switch | FTUE05c (Get my code) |
| FTUE05c | Enter This Code | FTUE05d (Open WhatsApp, iOS), FTUE04 (Continue once linked) |
| FTUE05d | iOS, code in the Dynamic Island | FTUE05c |
| FTUE05e | Android, code in the picture-in-picture window | FTUE05c |
| FTUE06 | Link Instagram | FTUE08 (Continue), FTUE04 (Link another app) |
| FTUE07 | Link Messenger | FTUE08 (Continue), FTUE04 (Link another app) |
| FTUE08 | Importing Chats | FTUE09 |
| FTUE09 | Get a Nudge | FTUE10 (either button) |
| FTUE10 | First Space | NewWorkspace0 (Create Space), FTUE11 (Maybe later) |
| FTUE11 | You're All Set | Chats (Open my chats) |

- FTUE01: the app name, the title "All Your Chats", and the subtitle "Together in one place, with a memory that helps you reply." A small illustration of chat bubbles, drawn as shapes. Two stacked 52px buttons: "Continue with Apple" (black, white label) and "Continue with Google" (white with a 1px hairline, black label). The build uses each provider's official sign-in button artwork. A terms line links to the Terms of Service and Privacy Policy. Neither button asks for an email or password.
- FTUE02: three pages, "One Inbox", "Memories That Help" and "Private by Design", with a page indicator ("Page 1 of 3"). The last page's button reads Continue.
- FTUE03: "About You", with the subtitle "We filled in your name from Apple. Add a photo if you like." An optional photo circle with the Camera icon. The name field is filled from Apple. The helper reads "Your name is shown to people you invite to a Space." There is no email or password field.
- FTUE04: three rows, WhatsApp ("Phone number and a pairing code"), Instagram ("Sign in with Instagram") and Messenger ("Sign in with Facebook"). Each has a Link control: a 32px tint glass pill with the Plus icon and the word "Link", a 44px hit area, and an aria-label such as "Link WhatsApp". A linked app shows the Check icon and "Linked". Continue is disabled until one app is linked, and then reads "Link an app to continue". The footnote reads "Your logins stay on this phone, and your messages never leave it. You can link more apps any time in Settings."
- FTUE05: "Link WhatsApp", with three numbered steps (your number, open WhatsApp, enter the code), a country row "Malaysia +60" with a change control, and a phone field. The footnote reads "We only use your number to get your link code from WhatsApp. We never message your contacts."
- FTUE05b: "Before You Switch", with six numbered steps in WhatsApp: open it; tap Settings (bottom right on iPhone, the three-dot menu at top right on Android); tap Linked devices; tap Link a device (WhatsApp may ask for Face ID or a passcode, and nothing is scanned); tap Link with phone number instead; type the code. The footnote says to keep the app open in the background. The code then shows in the Dynamic Island on iOS, or in a small floating window on Android. The primary button reads "Get my code".
- FTUE05c: "Enter This Code", with the 8-character code, shown as K7Q2-9XMB, and a countdown "Expires in 2:41". "Copy code" (Copy icon) changes to "Copied". When the code expires, the screen offers "Get a new code". The short steps repeat. The status reads "Waiting for WhatsApp…", with the footnote "We move on as soon as the link goes through." There is no QR code anywhere. "Open WhatsApp" goes to FTUE05d on iOS. On Android it leaves the app with the picture-in-picture window open. On success the screen shows "WhatsApp linked" and "Your WhatsApp chats will start showing up in a moment.", with Continue.
- FTUE05d (iOS): the WhatsApp screen with the code in the Dynamic Island. The compact view shows the countdown. The expanded view shows telephone.computer, the code and "WhatsApp › Linked devices › Link with phone number instead". Tapping it returns to FTUE05c. On phones without a Dynamic Island, a notification-style card shows the code, the countdown and the steps.
- FTUE05e (Android): a small picture-in-picture window over WhatsApp, with the code and "Tap Link with phone number instead". It has no buttons. The footnote reads "Tap the window to go back."
- FTUE06 and FTUE07: "Link Instagram" or "Link Messenger". The subtitle says the user signs in on the provider's own page, in a secure window, and comes back. Three facts: the sign-in opens in a secure window on this phone; only a sign-in token stays on this phone; only memories the user chooses to share leave it. The primary button, "Continue with Instagram" (or Facebook), opens the secure sign-in. The consent sheet reads "telephone.computer is asking to link this account." It lists what the app can do: "Read your messages, on this phone" and "Send a message only when you tap Send". The button reads "Continue as aisha.r". Success reads "Instagram linked".
- FTUE08: "Importing Chats", with the subtitle "Newest chats first. You can start using the app while this runs." One progress ring per app for the import onto the phone (C131): conversations WhatsApp has sent, chats ready and messages loaded, with the phase (waiting for your phone, receiving, creating chats). It never waits on a Space or the server. When done, the title reads "History imported", with a Done button. The footnote reads "Your chats are read on this phone. Memories appear as they are found." Continue is available during the import.
- FTUE09: "Get a Nudge". The body reads "We tell you when a message needs a reply, so nothing gets missed. Nothing else." An example card shows "Needs a reply" and "Wei Jie asked about Ah Ma's clinic. 3 suggested replies are ready." The footnote reads "Sender names and message previews show on this phone only. You can turn them off in Settings." "Turn on notifications" shows a stand-in for the system prompt, with "Don't Allow" and "Allow". "Not now" is the secondary button. Both go to FTUE10.
- FTUE10: "First Space", with the subtitle "A Space shares memories from chats you choose with family or teammates." A preview card for "Family" (3 chats, 4 members, two sample memories). The footnote reads "Not ready? Add a Space any time with the Plus icon after your chat tabs." "Create Space" goes to `NewWorkspace0.dc.html`. "Maybe later" goes to FTUE11.
- FTUE11: "You're All Set", with three summary rows, each with the Check icon: "3 chat apps linked", "185 chats imported" and "Memories appear as we find them". "Open my chats" goes to Chats.
- Memory reading progress (C131): once a Space exists, its screen (under the status line) and FTUE11 show how many of the Space's messages have been read for memories ("1,240 of 18,000 messages read"). FTUE11 shows it only when a Space was created.
- Every first-run wait has a budget (C131). Past it, the screen replaces its spinner with the reason and the fix (Retry, Get a new code, "Keep WhatsApp open on your phone"), never an endless spinner.

### 3.12 Android differences

Screens: `AndroidChats.dc.html`.

- Every screen has an M3 version. Each shared primitive has an Android variant: buttons, sheets, popovers, list rows, the search field, tab rows, badges, menus and confirmations. A screen is built from these primitives, so it exists on both platforms. The mock draws only the chat list. The other Android screens follow the iOS structure with M3 parts.
- Top app bar: an avatar icon button at the left, which opens Settings, and a Compose icon button (Compose icon) at the right.
- Tab row: M3 text tabs (All, Family, Work) at the large-title position. Each has the same top-right badge as iOS. The selected tab has a 3px tint indicator. The add button sits at the end of the row, as an M3 icon button with the New Space icon and the aria-label "New Space", and goes to `NewWorkspace0.dc.html`.
- Search bar: an M3 bar, 56px tall, fully rounded, with the surface-container-high fill (#E3E9EA), the Search icon and the placeholder "Search messages and memories". It opens the same search screen as iOS.
- List: M3 list items with no dividers. Rows are separated by spacing. Avatars and badges match iOS.
- Memory popover on Android: the M3 popup of section 3.2.
- Not on Android: no glass, no floating action button, no bottom navigation bar and no shadows.

## 4. New features the design introduces

- Memories per message (the Memory icon): record which memories cite each message, so a message can show its memory count and open its memories in the popover.
- Remember this: create one memory from a message through an extraction job. Undo cancels it.
- Delete one memory: remove it from search and suggestions, and invalidate the cached suggestions that cite it.
- Clear a chat's memories: invalidate every memory that cites the chat, the same rule as deleting a source, and stop using them for suggestions.
- Search in one chat: local search over one chat's messages and memories, with the chat as a fixed scope.
- Open a chat in the source app: per connector, and offered only where the connector supports it. WhatsApp direct chats can use the wa.me click-to-chat link. The research note of 2026-10-16 found no deep link into WhatsApp's linking screens.
- Media, links and docs gallery: a per-chat index of photos, links and files kept on the phone, with a count (248 in the mock).
- Live Activity (iOS) and Android picture-in-picture for the pairing code: started while the app is open, when a code is issued. It ends when linking completes or the code expires. The Android window is text-only, with no buttons.
- Subscription and All Plans screens: the design only. Billing stays deferred ([C62](decisions.md)). A pilot uses granted test entitlements, not payments.

## 5. Open points

None.
