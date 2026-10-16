# Mock-up v4: the owner's third review (overrides SPEC3, SPEC2, SPEC)

Read SPEC.md, SPEC2.md, SPEC3.md, then this file. Later files win.

## Global
- **No drop shadows** on cards, sheets, headers or glass surfaces. Glass keeps its blur, its translucent fill, its 1px light edge and its inset top highlight. Remove `0 8px 28px` style outer shadows from the `.glass` classes in your files.
- **Primary bottom action, iOS 26 Liquid Glass.**
  - The primary button IS the glass: a prominent tinted Liquid Glass capsule, 52px tall, inset 16px from each side, bottom at 34px + 8px.
  - Tint fill `rgba(11,111,120,0.88)` with backdrop blur, a light 1px top edge highlight and white 17px semibold label.
  - No card or bar wrapped around it.
  - Content scrolls under it, with an iOS 26 scroll-edge effect: a soft bottom fade/blur strip about 90px tall, from transparent to the page background.
  - A secondary action is a plain glass capsule (same size, label in tint) stacked 8px above it, or a top-bar text button where noted.
  - **Android:** an M3 filled button (primary `#006971`, 40px tall, fully rounded) on a flat surface-container bottom surface, 80px tall, with no shadow.
- **No voice or mic** anywhere in the first design. The composer is attach (+), text field, wand, and send (disabled until there is text).
- **Photos and media are full width, as in WhatsApp.**
  - A photo message fills its bubble at the message max width (≈300px) with a 3px inset, aspect 4:3, and concentric corners.
  - The time sits as a small dark-glass pill on the photo's bottom-right.
  - In groups, the sender name is above the photo inside the bubble.
- **The memory sparkle sits inside the bubble, at the top-right, on the same line as the sender's name.** It is one sparkle for one memory and two overlapping for several, in tint, 14px, linking to Sources.dc.html. A message without a name line has it at the bubble's top-right corner inside. Nothing sits outside the bubble.
- **iOS section headers in menus** use the iOS menu section style: a group separated by an 8px gap, with an optional title in 13px regular secondary label, sentence case.

## Main (Main.dc.html)
- **Remove the inset card around the chat list.** That card made the empty gutters the owner saw. The list is full-bleed, edge to edge, on a white page background `#FFFFFF`, as in iOS Messages.
  - Rows keep a 16px inner inset and separators inset to 80px.
  - The search capsule keeps 16px margins and uses the fill `rgba(120,120,128,0.12)`.
- **Native iOS tabs:** all tabs the same size, 28px bold.
  - Selected: label `#000`. Unselected: secondary label.
  - No underline indicator (that is the Android convention).
  - Badges at each tab's top-right.
  - The add-workspace circle at the end.
  - The row starts at the 20px margin.
- Android keeps its small M3 tabs with the indicator.

## Conversation, Reply, Reply collapsed, Long-press
- **The inline suggestion card aligns with the receiver**, the incoming side: its left edge on the incoming bubbles' left edge, just after the 36px avatar column, at the message max width.
- Apply the global photo, sparkle and composer rules: the photo full width, the sparkle inside the bubble top-right on the name line, no mic.
- **Reply collapsed (SuggestionsCollapsed.dc.html):**
  - the cloned message shows up to 2 lines, then ellipsis;
  - the capsule shows only the sparkle glyph and "3", with no word;
  - clear icons: a reply arrow (arrowshape.turn.up.left idea) at the left of the strip and a chevron-up at the right.
- **Long-press:** the "In memories" heading becomes an iOS menu section: a separate glass menu group under an 8px gap, with a small section title "Memories" in 13px secondary. Not a bold heading.

## Chat settings (ChatSettings.dc.html)
- **The header's "WhatsApp" text becomes an "Open in WhatsApp" action:** a glass circle button in the action row, with the WhatsApp badge glyph and a small arrow up-right, labelled "Open in app" underneath. It opens the chat in the source app.
- Add **Media, links and docs**: a row with a value of "248" and a strip of 4 square photo placeholders (concentric radii) above it.
- Add **Starred messages**.
- **Add every feature WhatsApp supports for a group chat, in native grouped lists:**
  - Group description (one line of text, with an edit chevron);
  - Disappearing messages ("Off");
  - Encryption ("Messages are end-to-end encrypted" with a lock glyph);
  - Group permissions (shown when you are an admin; Mum is admin here, so show it greyed for the user);
  - Invite via link;
  - destructive at the bottom: Exit group, Report group.
- A caption: "Options follow what WhatsApp supports for this chat."
- Keep the Memories, Clear all memories, Workspace and Remove from workspace rows and their confirmations.

## Settings (Settings.dc.html)
- The profile row says "Signed in with Apple" under the name, with no email.
- **Delete account** confirms with "Confirm with Apple" instead of a password.

## New workspace (NewWorkspace0–4, Plans)
- **Step 0:** the Continue is the prominent Liquid Glass button from Global.
- **Step 2:** remove the shadow on the header and card (Global).
- **Step 3:**
  - "Skip" moves to a top-right nav text button; the bottom has only the Continue glass button. Remove "Skip for now" from the bottom.
  - The caption reads exactly "People you have chatted with recently on your linked chat apps. Don't see your contact?", followed by an info button (circle-i glyph, 44px tap area). The button toggles, through state, an inline note on a glass surface: "Only people you've messaged on WhatsApp, Instagram or Messenger appear here. You can also invite anyone by email or with the invite link."
- **Plans:** "Terms of Service" and "Privacy Policy" are text links at the very bottom of the scrolling page content. Only "Restore purchase" stays near the primary button, as a plain text button above it.
- Every step uses the Global primary-button rule.

## First run (FTUE01–11)
- **Sign-in is Apple and Google only.** Password sign-in is removed (owner decision C126).
  - FTUE01 Welcome replaces "Already have an account?" and Get started with two buttons, which cover new and returning users:
    - "Continue with Apple": a black capsule, white label, a small 18px rounded placeholder square for the logo;
    - "Continue with Google": a white capsule with the hairline fill, black label, the same placeholder square for the logo.
    - Do not draw the real logos; the placeholder squares carry `aria-hidden`.
  - Either button goes to FTUE02.
- **FTUE03 becomes "About you"**, no longer Create account: the name prefilled from Apple ("Aisha Rahman"), an optional profile photo circle with a camera glyph, the note "Your name is shown to people you invite to a workspace.", and Continue → FTUE04. No email or password fields anywhere.
- **FTUE04 Link buttons** become an icon: a 32px tint glass circle with a plus glyph, and `aria-label` "Link WhatsApp" (Instagram, Messenger). A linked app shows a check glyph and "Linked" instead.
- **Typography and spacing are one strict system on every FTUE screen.** The owner found them "a bit all over the place".
  - Side margins 20px.
  - Optional top bar 44px at y=54: a back chevron at the left, and Skip at the right where present.
  - Title 34/41 bold, top at y=120. Subtitle 17/22 regular secondary, 12px below the title, max 3 lines.
  - Illustration area: a fixed 280px tall box, centred, 32px below the subtitle.
  - Lists and forms start 24px below the subtitle, when there is no illustration.
  - Body text 17/22. Captions 13/18 secondary.
  - The primary button follows Global. A page indicator, where present, sits 16px above the button.
  - Sizes come from the type scale only: 34, 22, 17, 15, 13. No other sizes.
- Keep the flow, the links and the tweaks from v3.
