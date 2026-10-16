# telephone.computer: final UI mockup spec (shared by all workers)

You are building artboards for a clickable phone prototype of the telephone.computer messenger app. The owner will review it before the app's screens are rebuilt. Every artboard is one `.dc.html` file in `ui-canvas/project/`. Follow this spec exactly so the screens from three workers look like one app.

## The product in one paragraph
One messenger for WhatsApp, Instagram and Facebook Messenger, with all chats in one list. Users sort chats into **groups**:
- **All Chats** is built in and cannot be deleted.
- **Free groups** are local filters on the phone.
- **Paid groups** share AI **memories** (short facts drawn from chats, each citing its source messages) with the group's members.

The app marks messages that need a reply. For such a message it shows the real replies first (only explicit reply links), then up to 3 **suggested replies**. Tapping one fills the composer, and sending is always explicit. A magic-wand button takes a prompt to refine the suggestion. Raw messages never leave the phone; only memories are shared. The UI is in English, and chats mix English, Malay and Chinese (Malaysia first).

## Product rules the screens must show
- No bottom tab bar, no calls.
- Groups are switched from a Telegram-like left sidebar or drawer, opened from a top-left button.
- One mixed chat list: every row shows its source network badge. When two accounts of one network exist, the row names the account.
- The composer shows send states: sending (clock), sent (check), "Not sent · Retry" (retryable), "Couldn't send" (permanent), "Waiting for network" (queued offline).
- Real replies show before suggestions.
- Memories show the owner ("Yours" or "Shared by Mei"), the source network, the chat, the timestamp, and whether the source is still available. A superseded memory is struck through and links to the memory that replaced it.
- Adding a chat to a paid group explains which memories become shared. "Select all" includes future chats.
- WhatsApp is linked with a phone number and a pairing code shown in the app (Settings → Linked devices → Link with phone number instead). No QR code.
- The notification setting "Show sender and message preview" applies to this phone only.

## Look: "Quiet Glass" (iOS 26 Liquid Glass first; the Android artboard uses Material 3 with the same structure)
- **Frame:** phone artboard root fixed at `width: 390px; height: 844px; overflow: hidden; position: relative`. No fake status bar. Leave 54px of empty top inset (background only) where the status bar would be, and 34px of bottom inset.
- **Font (iOS artboards):** `font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", system-ui, sans-serif`. Sizes:
  - large title 34/41 weight 700, letter-spacing 0.2px;
  - nav title 17/22 weight 600;
  - body 17/22;
  - row title 16/21 weight 600;
  - row preview 15/20;
  - caption 13/18;
  - micro 11/13 weight 600, letter-spacing 0.3px, uppercase for section labels.
- **Colours:**
  - background `#F2F4F6`; cell and card surface `#FFFFFF`;
  - text primary `#0F1419`, secondary `#56616B`, tertiary `#66717B`; hairline `#E1E5E9`;
  - accent "Dial" teal `#0B6F78`, used for unread badges, links, primary buttons and outgoing bubbles, with white text on it;
  - accent tint `#DDF0F1`;
  - danger `#B42318`; warning/offline `#9A5B00`.
- **Network badges:** 16px circles with a 2px white ring, at the avatar's bottom-right.
  - WhatsApp `#168A4A`, Instagram `#C1356F`, Messenger `#0A6CF0`.
  - Inside each, a simple 9px white stroke glyph (a chat bubble with a small handset for WhatsApp, a rounded square with a dot for Instagram, a bubble with a zig-zag for Messenger).
  - Never draw the real logos.
- **Avatars:** 52px circles (chat list), 36px (timeline senders), 40px (other lists). Show initials, weight 600, in a dark tint on a light tint. Rotate through `#E4ECF7/#24456E`, `#F6E7DC/#7A3E14`, `#E3F1E6/#1F5A2E`, `#EFE5F5/#5A2D78`, `#F5E9E9/#7A2323`, `#E6EEF0/#21505A`.
- **Glass:** for floating bars, capsule buttons, the composer and sheets, put these classes in `<helmet><style>`:
  - `.glass { background: rgba(255,255,255,0.68); -webkit-backdrop-filter: blur(24px) saturate(1.8); backdrop-filter: blur(24px) saturate(1.8); border: 1px solid rgba(255,255,255,0.7); box-shadow: inset 0 1px 0 rgba(255,255,255,0.9), 0 8px 28px rgba(15,20,25,0.10); }`
  - `.glass-dark` uses `rgba(250,251,252,0.82)` for sheets.
  - Glass floats over content: the top controls and the composer sit over scrolled content, so some content shows under them.
- **Top controls:** two floating 44×44 glass circle buttons at top 58px: left = sidebar icon, right = compose or context action. On a pushed screen the left one is a back chevron. The large title sits below at top 110px, left 20px. A pushed screen has a centred glass capsule title instead.
- **Radii:**
  - cards and grouped cells 18;
  - capsule buttons and fields 22 (height 44);
  - message bubbles 20, with a 6px corner on the tail side;
  - bottom sheets 30 on top.
- **Spacing:** 4, 8, 12, 16, 20, 24, 32. Screen side padding 16 (lists) or 20 (titles).
- **Lists:** chat rows 76px tall, avatar left at 16px, text at 80px, time top-right in caption tertiary, unread badge (accent pill, min 22px, white 13px semibold) bottom-right. Hairlines are inset to 80px.
- **Bubbles:**
  - Incoming: white with a 1px `#E1E5E9` border.
  - Outgoing: solid accent `#0B6F78`, white text.
  - Max width 78%, padding 9px 13px. Time and status inside the bubble at the bottom-right, 11px.
  - A group sender name above incoming bubbles: 13px semibold in the sender's tint colour.
  - A reply quote inside the bubble: a 3px accent bar and a tinted box with the quoted sender and text.
  - A photo message: a 220×165 frame, radius 16, a muted placeholder fill `#D9E0E6` with a small inline-SVG image icon. No external images.
- **Replyable marker:** a message that needs a reply gets a small accent "Needs reply" pill under the bubble. Its suggestions panel opens above the composer.
- **Icons:** inline `<svg>` strokes only, 1.75px stroke, `stroke="currentColor"`, `fill="none"`, round caps, 22px in buttons. No emoji anywhere. Icon-only buttons need `aria-label`. Decorative SVG gets `aria-hidden="true"`.
- **Contrast:** text needs 4.5:1. Do not put grey text on tinted fills. Touch targets are at least 44px.

### Android artboard (Material 3, same structure)
- Font `"Roboto Flex", system-ui, sans-serif`, loaded with a Google Fonts css2 `<link>` inside `<helmet>`.
- A Material 3 top app bar: a nav-drawer icon button at the left, a 22px/28px title, a search icon and an avatar at the right.
- A Material search bar pill below it (56px tall, surface container `#E9EEF0`).
- Flat list items: no glass, surface `#F8FAFB`, the same accent `#0B6F78` and the same badges.
- A Material FAB (56px, radius 16, accent container `#BDE9EC` with the icon `#00363B`) at the bottom-right for "New chat".
- Still no bottom navigation bar.

## Sample content: use these, never lorem ipsum
- Linked networks: WhatsApp (+60 12-345 6789), Instagram (@aisha.r), Messenger (Aisha Rahman).
- Chats in All Chats, newest first:
  1. Mum (WhatsApp, 2 unread, 9:41): "Jom makan tonight? Dad's buying satay"
  2. Tan family (WhatsApp group, 5 unread, 9:12): "Wei Jie: 明天几点到？"
  3. Priya Nair (Instagram, 9:02): "That café was so good, sending pics"
  4. Badminton Sat (WhatsApp group, 8:47): "Daniel: Court 3 booked, 8am ok?"
  5. Office — Q4 launch (Messenger group, Yesterday): "Mei Lin: Deck v3 uploaded"
  6. Wei Jie Tan (WhatsApp, Yesterday): "OK la, see you at 8"
  7. Hafiz (Messenger, Tue): "Can pass me the charger tomorrow?"
  8. Sarah Lim (Instagram, Mon): "Photo"
  9. Landlord — Encik Rahim (WhatsApp, Sun): "Rent reminder for November"
- Groups:
  - All Chats (9);
  - free filters: "Unread" (3), "Friends" (4);
  - paid groups: "Family" (3 chats, 4 members), "Work" (2 chats, 6 members).
- Conversation sample (Tan family): messages from Wei Jie (明天几点到？), Mum ("Lunch at 12, bring the durian"), the user ("I'll reach around 11:30"), a photo from Auntie Grace, and Wei Jie's message "Can someone pick up Ah Ma from the clinic at 11?", which is marked Needs reply.
- Suggested replies for Ah Ma:
  1. "I can pick her up, I'll leave at 10:30"
  2. "Can't make 11, can someone else go? I can do 12:30"
  3. "Which clinic ah? Send me the location"
- An actual reply already sent by someone else, shown first: Daniel replied "I'm near there, I can go".
- Memories (paid group Family):
  - "Ah Ma's clinic check-up is every second Saturday at Klinik Desa Damansara" (Yours · WhatsApp · Tan family · 12 Oct · source available).
  - "Wei Jie is vegetarian on the 1st and 15th of the lunar month" (Shared by Mei · WhatsApp · Wei Jie Tan · 3 Oct).
  - Superseded, struck through: "Family lunch is at Mum's place on Sundays", replaced by "Family lunch moved to Auntie Grace's from November" (Yours · WhatsApp · Tan family · 14 Oct).
- Devices: "This phone (Pixel 8)", "iPhone 17 — last active 2h ago".
- Pairing code: `K7Q2-9XMB`, expires in 2:41.
- Anything unknown: a bracketed placeholder such as `[PRICE / month]`.

## The .dc.html file format: rules that fail silently if broken
Each artboard is exactly this skeleton, filled in:

```html
<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Chats — All Chats</title>
<script src="./support.js"></script>
</head>
<body>
<x-dc>
<helmet>
<style>
body{margin:0}
a{color:#0B6F78;text-decoration:none}a:hover{color:#08555c}
.glass{...as above...}
</style>
</helmet>
<div style="width: 390px; height: 844px; position: relative; overflow: hidden; background: #F2F4F6; font-family: -apple-system, BlinkMacSystemFont, 'SF Pro Text', system-ui, sans-serif; color: #0F1419">
  ... screen ...
</div>
</x-dc>
<script type="text/x-dc" data-dc-script data-props='{"$preview":{"width":390,"height":844}}'>
class Component extends DCLogic {
  renderVals() { return {}; }
}
</script>
</body>
</html>
```

- Keep `<script src="./support.js"></script>` in `<head>` EXACTLY. Close every non-void element. Quote every attribute.
- All UI is markup inside `<x-dc>`. Never build UI from script (`innerHTML`, `appendChild`). The script block is required: classic JS, `class Component extends DCLogic`, no imports.
- `{{hole}}` is a dotted lookup into `renderVals()` only, never an expression. Compute in `renderVals()`.
- Events use JSX camelCase on whole values: `onClick="{{ pick }}"`, where `pick` is a function returned by `renderVals()`. Keep state in `this.state`/`this.setState`.
- Conditionals: `<sc-if value="{{ flag }}" hint-placeholder-val="{{ true }}">…</sc-if>`. Loops: `<sc-for list="{{ items }}" as="item" hint-placeholder-count="3">…{{ item.x }}…</sc-for>`. Per-item handlers go on each item in `renderVals()`.
- Most content should be literal markup, not data, so the owner can retype copy in place. Use `sc-for` only where it really helps.
- **Links between screens:** `<a href="Conversation.dc.html">` (relative path). Style the `<a>` itself as the button or row; a `<button>` inside an `<a>` swallows the click. Use real `<button>` for in-screen actions and real `<input>` with `<label>` for fields.
- Inline `style="…"` for element styling (the editor's properties panel edits it). `<helmet><style>` holds only page basics, `a`/`a:hover` colours and shared classes such as `.glass`.
- Layout sibling groups with flex or grid plus `gap`. Absolute positioning only for floating glass controls, the composer and sheets.
- No network requests except a Google Fonts css2 `<link>` inside `<helmet>` (Android only). No `<iframe>`, `<object>`, `<embed>`, images or data URIs. No global keydown handlers.
- `data-props` is single-quoted JSON. Keep it to `$preview` unless a lever really helps. Do not add text-copy props.
- File names are given per worker. Write each file directly with your file-writing tool, one file at a time, into `/private/tmp/claude-501/-Users-user-Documents-projects-telephone-computer/f6aa894c-16c1-422f-b079-b732556818bb/scratchpad/ui-canvas/project/`. Do NOT render, screenshot, open a browser or install anything to check. Do NOT touch files other than yours. Do NOT edit `canvas.json`.

## All screens in the prototype (for linking)
- `Main.dc.html`: chat list, All Chats.
- `Drawer.dc.html`: groups sidebar over the dimmed list.
- `Conversation.dc.html`: Tan family timeline with composer states.
- `Suggestions.dc.html`: the Needs reply message opened, actual reply first, 3 suggestions, wand refine field.
- `NewGroup.dc.html`: create a paid group, choose chats, Select all, sharing explanation.
- `Memories.dc.html`: Family group memories.
- `Search.dc.html`: search across messages on the phone and group memories.
- `Connect.dc.html`: connect a network and the WhatsApp pairing code.
- `Settings.dc.html`: connections, devices, notifications, groups, privacy.
- `AndroidChats.dc.html`: the Material 3 chat list.

Links to use:
- Main: sidebar button → Drawer; Tan family row → Conversation; search field → Search.
- Drawer: All Chats → Main; Family → Memories; "New paid group" → NewGroup; Settings → Settings; "Connect a network" → Connect.
- Conversation: back → Main; the Needs reply pill → Suggestions.
- Suggestions: back → Conversation.
- NewGroup, Memories, Search, Connect and Settings: back → Main or Drawer, as fits.
