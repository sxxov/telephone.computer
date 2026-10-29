# Final UI requirements

Approved by the owner on 2026-10-17 as mock-up v5 ([C127](decisions.md)). Canvas: https://claude.ai/artifact/5c3kpDTXB33HvHbRNtXcze. The screens are in `docs/requirements/ui-mockup/screens/`. The screens are a reference for content, copy and flow, not a pixel spec: platform guidelines and responsive layout win, and the app uses each platform's own components wherever one exists ([C132](decisions.md)). This file holds the rules. Where a screen and a rule disagree, this file wins. The owner's answers of 2026-10-17 on the open points are written in as rules ([C128](decisions.md), [C132](decisions.md)).

## 0. App rules (C139)

The owner's preferences that override a platform default. They win over every later section of this file, and each
is implemented once, by the theme or the one component named, as described in the
[UI library](../architecture/ui-library.md) (§6 there). Where a later section still says otherwise, this section is
right and that sentence is out of date.

| Rule | What |
| --- | --- |
| R-1 | A raised surface (list group, card, incoming bubble) is lighter than what it sits on, in light and dark, on both platforms, inside sheets too: a sheet that holds groups takes the page tone, and its groups are lighter. |
| R-2 | Greys are pure greyscale wherever the app picks a colour, on both platforms (iOS included). System bars, menus, alerts and the keyboard keep their own materials. |
| R-3 | On iOS every control the app draws that floats above the background is Liquid Glass ([C147](decisions.md), reversing the flat fills of AD1-1): buttons (the one primary in the prominent tinted glass, the others plain glass; bar, page and in-row buttons, icon buttons, tiles, segmented controls), chips and pills, inputs and fields. List rows and other background surfaces, chat bubbles with their suggestion rows, and profile pictures are not glass. Bar buttons, menus, the composer and other system components keep the system's own glass; the composer's attach circle, field and send circle are three separate glass shapes in no shared container (§3.2, [C150](decisions.md)). |
| R-4 | Each screen has one primary action, always drawn prominent. |
| R-5 | Single choice is a radio on both platforms. Multiple choice is a leading round check on iOS and a checkbox on Android. |
| R-6 | One search field look per platform. On list screens it sits at the top under the title and above any filter pills; pickers follow the picker's order (title, picked chats, help text, search, Select All, list). Android's is 48 dp. |
| R-7 | Filters such as Spaces are horizontally scrolling pills with the add button as the last pill. No tabs or segmented control. A selected pill takes the accent fill. |
| R-8 | On every pushed page, back is the system's chevron alone, without the previous title, at the system size (one back form everywhere; a long previous title never pushes a centred title off centre). |
| R-9 | No app-drawn shadows. Modal overlays (sheets, the reply sheet) dim what is behind them. System menus keep their own look; the iOS long-press preview drops its shadow if the system allows it. |
| R-10 | Explanations in flows sit in callouts. |
| R-11 | Icons are sized by the text beside them ([C142](decisions.md)): an icon beside words is 1em of those words and grows with them; an icon on its own (icon buttons, bars, a row's leading glyph, hero) takes one standalone size per platform and grows with text. Never per screen. |
| R-12 | Both platforms share each screen's structure; they differ only in platform conventions inside the kit. |
| R-13 | A profile header carries its actions as buttons under the photo, on both platforms. |

## 1. Platform and look

### 1.1 Platforms

- Each platform's own components come first ([C132](decisions.md)). On iOS 26 and later these are the system navigation bar, toolbars, search bar, sheets, alerts, menus, context menus, popovers, lists and buttons (UIKit, and SwiftUI through `@expo/ui`), which draw Liquid Glass themselves. Custom views use glass for floating controls the system has no component for, such as the composer, and for every button the app draws (§0 R-3), but never for content such as rows and cards.
- Android phones use Material 3 components (Jetpack Compose through `@expo/ui`) with a monochrome palette: neutral greys and no wallpaper colour ([C135](decisions.md)). Android has no glass.
- Every screen has an Android version (section 3.12).
- The UI is in English only. Chat content can be English, Malay or Chinese.
- There is no bottom tab bar, no calls, and no voice or mic input.
- Light and dark appearance follow the system setting.
- No brand colour ([C135](decisions.md)). System components keep the platform's own colours (iOS 26's monochrome bar items, system switches and alerts; Material 3's roles). Where the app has to pick a colour itself, it uses the accent: a high-contrast neutral in the style of Vercel.
- Layout is responsive. Safe areas, bar heights and text sizes come from the device, and every screen works from the smallest supported phone to the largest, at every text size. Nothing assumes a status bar or home indicator height.

### 1.2 Colours

Colours come from one design system of semantic tokens in the style of shadcn and Tailwind: each token has a name, a light value and a dark value ([C132](decisions.md)). On iOS a token resolves to a system colour (`PlatformColor`) where one fits, except greys: wherever the app picks a grey itself it is pure greyscale, never the system's tinted grey (§0 R-2). Where the app picks a colour itself, it is the neutral accent: near-black #171717 in light mode and near-white #EDEDED in dark mode, with the opposite neutral for text on it ([C135](decisions.md)). On Android a token resolves to a monochrome Material 3 light and dark scheme, with no hue. Components and screens name tokens, never colour values. The tables below give the light values. Dark values come from the system's dark colours and the M3 dark scheme, and every pair meets section 1.9.

| Role (theme v1 token) | iOS light / dark | Android light / dark | Use |
| --- | --- | --- | --- |
| `surface.plain` (backgroundList) | #FFFFFF / #000000 | the page: #EEEEEE / #000000 | The iOS chat list, with nothing raised on it. Android has no plain page |
| `surface.screen.base` (background, backgroundGrouped) | #F2F2F2 / #000000 | #EEEEEE / #000000 | Every page, the conversation's included |
| `surface.screen.raised` (card, cardGrouped, bubbleIn) | #FFFFFF / #1C1C1C | #FFFFFF / #1C1C1C | Groups, cards, incoming bubbles, the Android chats container |
| `surface.screen.inset` (muted, secondary, accent, floating) | #E2E2E2 / #303030 | #E2E2E2 / #303030 | Fields, the search field, chips and quiet fills |
| `surface.modal.base` (popover) | #F2F2F2 / #1C1C1C | #EEEEEE / #1C1C1C | Sheets, dialogs and menus: the page tone in light, a step up in dark |
| `surface.modal.raised` | #FFFFFF / #262626 | #FFFFFF / #262626 | Groups and cards in a sheet |
| `surface.modal.inset` | #E2E2E2 / #383838 | #E2E2E2 / #383838 | Fields in a sheet |
| `text.primary` (foreground) | label: #000000 / #FFFFFF | #171717 / #EDEDED | Titles, row titles, body text |
| `text.secondary` (mutedForeground) | rgba(60,60,60,0.78) / rgba(235,235,235,0.60) | #4A4A4A / #A3A3A3 | Previews, captions, supporting text |
| `text.tertiary` (subtle) | rgba(60,60,60,0.30) / rgba(235,235,235,0.30) | #737373 / #8A8A8A | Decoration only: chevrons, disabled glyphs |
| `text.disabled` (disabledForeground) | rgba(60,60,60,0.60) / rgba(235,235,235,0.30) | rgba(23,23,23,0.38) / rgba(237,237,237,0.38) | Disabled labels |
| `text.onAccent` (primaryForeground) | #FFFFFF / #0A0A0A | #FFFFFF / #0A0A0A | Text on the accent |
| `text.onAccentSecondary` | rgba(255,255,255,0.70) / rgba(10,10,10,0.60) | the same | A quieter line on the accent: the count in the chosen pill |
| `text.onMine` | #FFFFFF / #EDEDED | #FFFFFF / #EDEDED | Text on the person's own messages (`accent.mine`) |
| `text.onDestructive` | #FFFFFF / #FFFFFF | #FFFFFF / #0A0A0A | The label of a filled destructive control: white on iOS in both appearances |
| `text.onMedia` (fixedForeground) | #FFFFFF | #FFFFFF | Text on a network badge or a photo |
| `accent.fill` (primary, ring) | #171717 / #EDEDED | #171717 / #EDEDED | Primary buttons, the selected pill, unread badges, selection marks, links |
| `accent.mine` | #171717 / #3A3A3A | #171717 / #3A3A3A | The person's own messages: the accent in light, a mid-dark grey step in dark ([C144](decisions.md)) |
| `status.destructive` | #B22922 / #FF7870 | #BA1A1A / #FFB4AB | Destructive text and glyphs the app draws |
| `status.destructiveFill` | #B22922 / #D63B33 (Increase Contrast #96231C / #C4322B) | #BA1A1A / #FFB4AB | The fill of a filled destructive control and a destructive swipe action: in light the red of destructive words; in iOS dark the same hue deeper, under a white label (4.6:1) |
| `status.failure`, `status.offline` | #B22922 / #FF7870; #8F5400 / #FFB454 | #BA1A1A / #FFB4AB; #8F5400 / #FFB454 | "Couldn't send", Retry; "Waiting for network" |
| `line.separator` (border) | rgba(60,60,60,0.29) / rgba(84,84,84,0.65) | #CACACA / #333333 | Inset hairlines and dividers |
| `state.pressed` | #D8D8D8 / #3A3A3A | rgba(23,23,23,0.10) / rgba(237,237,237,0.10) | A pressed row's highlight; Android's ripple |
| `state.selected` (container) | #D8D8D8 / #3A3A3A | #D8D8D8 / #3A3A3A | A menu's picked item, an icon container |
| `state.disabledFill` (disabled) | #F9F9F9 / #141414 | #F7F7F7 / #141414 | A disabled control's fill: opaque, lighter than the page and as far from it as from white in light |
| `scrim.modal`, `scrim.media` | rgba(0,0,0,0.32) / rgba(0,0,0,0.50); rgba(0,0,0,0.55) | the same | Behind a modal sheet or dialog (§0 R-9); the pill behind a photo's time |

The values are theme v2's (`src/ui/theme/reference.ts`, roles in `colors.ts`, UL-02). The ladder is pinned by a test: a raised surface is lighter than its base in both contexts, light and dark (§0 R-1), and every grey the app picks is pure greyscale on both platforms (§0 R-2); system bars, menus, alerts and the keyboard keep their own colours.

App tokens beyond these: bubble-in, bubble-out, failure, offline, the network colours, the avatar fill and the photo placeholder.

iOS, light:

| Role | Value | Use |
| --- | --- | --- |
| Chat list background | #FFFFFF | The full-width chat list (`surface.plain`) |
| Page | #F2F2F2 | Every other screen (`surface.screen.base`), and a sheet (`surface.modal.base`) |
| Groups and cards | #FFFFFF | Raised on the page (`surface.screen.raised`) |
| Label | #000000 | Titles, row titles, body text (the system's label) |
| Secondary label | rgba(60,60,60,0.78); dark rgba(235,235,235,0.60) | Previews, captions, menu section titles. 0.78 keeps 4.5:1 on every fill, where the system's 0.60 is 3.4:1 on white |
| Tertiary label | rgba(60,60,60,0.30) | Decoration only, never meaning |
| Separator | rgba(60,60,60,0.29) | Inset hairlines inside lists |
| Fill | #E2E2E2 (dark #303030) | Search capsule, chips, quote boxes and other quiet fills (`surface.screen.inset`) |
| Accent | #171717 (dark: #EDEDED) | Primary buttons, the selected pill, unread badges, outgoing bubbles in light (dark: a mid-dark grey step, [C144](decisions.md)), selection checks and rings, links in content. System switches and bar items keep their system colours |
| Destructive | #B22922 in app-drawn text; dark #FF7870 | Destructive text and glyphs the app draws. The filled destructive control is #B22922 in light and the same hue deeper in dark (#D63B33), both under a white label. System alerts and menus keep the system's own red |
| Failure | #B22922 | "Not sent · Retry", "Couldn't send", Retry |
| Offline | #8F5400 | "Waiting for network" |
| Glass | Drawn by the system | Bars, toolbars, sheets, popovers, menus, the composer and every button the app draws (§0 R-3) |

Android, light (monochrome Material 3; exact greys are set by the NU-17 tokens and their contrast tests):

| Role | Value |
| --- | --- |
| Page | #EEEEEE, M3's surfaceContainer (`surface.screen.base`); a sheet, a dialog and a menu take it too (`surface.modal.base`) |
| Groups, cards and the chats container | #FFFFFF, M3's surfaceContainerLowest (`surface.screen.raised`), lighter than the page (§0 R-1) |
| Fields and quiet fills | #E2E2E2 (`surface.screen.inset`) |
| Primary / on primary | #171717 / #FFFFFF (dark: #EDEDED / #0A0A0A) |
| Selected item, icon container | #D8D8D8 (`state.selected`) |
| On surface / on surface variant | #171717 / #4A4A4A |
| Outline variant | #CACACA, dividers only |

Both platforms:

- Network badges keep their identifying colours, because they tell the source apart: WhatsApp #168A4A, Instagram #C1356F, Messenger #0A6CF0.
- Avatar initials are weight 600 on a neutral grey, as the system's monograms are: dark grey initials on a light grey (about #E5E5EA / #3C3C43) in light mode, light on dark grey (about #3A3A3C / #EBEBF5) in dark mode. There is no per-person colour.
- Photo placeholders use a neutral grey (about #E5E5EA; dark #2C2C2E).

The avatar and photo greys are pure greyscale (§0 R-2): the monogram is #E2E2E2 with #3C3C3C initials (dark #303030 with #EBEBEB), and the photo placeholder #E2E2E2 (dark #303030), on both platforms.

### 1.3 Type scale

Text uses the platform's text styles, so it follows Dynamic Type on iOS and the font size setting on Android ([C132](decisions.md)). On Android the same roles map to the M3 type scale (section 1.10). The sizes below are the iOS styles at the default text size.

| Style | iOS text style | Size / line at default | Weight | Used for |
| --- | --- | --- | --- | --- |
| `screenTitle` | Large Title | 34 / 41 | Bold | Every large title, first-run and flow steps included; the system large title wherever there is a bar |
| `heading` | Title 2 | 22 / 28 | Semibold | Headings in sheets, dialogs and first-run feature pages |
| `display` | Large Title ramp | 60 / 72 | Bold | One big number (the gift) |
| (nav title) | Headline | 17 / 22 | Semibold | The bar title, drawn by the system |
| `sectionHeader` | Title 3 | 20 / 25 | Bold | Sentence-case list section headers |
| `rowTitle` | Body | 17 / 22 | Regular; strong Semibold | A list item's headline; a person's or chat's name is `rowTitle` strong |
| `body` | Body | 17 / 22 | Regular | Body text and first-run subtitles |
| `supporting` | Subheadline | 15 / 20 | Regular | Chat previews and supporting text |
| `button` | Headline | 17 / 22 | Semibold | Labels of the buttons the kit draws; system buttons set their own |
| `smallButton` | Subheadline | 15 / 20 | Semibold | Small buttons and chips |
| `caption` | Footnote | 13 / 18 | Regular | Captions, footers, times in rows, menu section titles |
| `micro` | Caption 2 | 11 / 13 | Semibold | Badge numerals, times inside bubbles |
| `tabLabel` | Subheadline (the system draws its own segments) | 15 / 20 | Semibold | Segment labels |

Each style also names its SwiftUI text style and weight and its Compose typography, so text in a native host matches (`src/ui/theme/typeStyles.ts`, `nativeFont`). `strong` is the same style one weight heavier, never another size: semibold on a regular style, bold on a semibold one. The text buttons of the `smallButton` line are the flat buttons of §0 R-3 on iOS.

- No small all-caps labels, anywhere.
- First-run screens use only the Large Title, Title 2, Body, Subheadline and Footnote styles.
- No text sits in a box of fixed height. A view that holds text grows with it.

### 1.4 Spacing and layout

- Spacing uses a 4-point scale in the Tailwind style: 4, 8, 12, 16, 20, 24, 32.
- Side margins follow the platform's layout margins (on iPhone, 16 for lists and 20 for titles at the default size). Content keeps a readable width on wide screens.
- Bars, large titles, toolbars and sheets are the platform's own, with the platform's metrics. The mock's offsets, such as controls 58 from the top and a large title at 110, are reference only.
- Chat rows are about 76 tall at the default text size and grow with the text. The avatar is 52, and separators are inset to the text.
- Avatars are 52 in chat rows, 40 in other lists, 36 in the timeline and the conversation title, and 96 in the chat settings header.
- Touch targets are at least 44pt on iOS and 48dp on Android. A smaller visual control keeps that hit area.
- Floating controls (the composer, the primary button) sit over scrolled content, which runs under them with the platform's scroll edge effect.
- The reply sheet has two heights: a strip above the composer and about half the screen (section 3.4). Search uses the platform's search bar (section 3.6).
- First-run pages use the platform's bar (back at the leading side as a chevron only (§0 R-8), Skip at the trailing side) and its large title. Under the title come a subtitle (Body, secondary, at most three lines), an optional illustration that scales with the width, and any list or form. A page indicator sits above the button. The mock's pixel offsets are reference only.

### 1.5 Shape and corners

- Platform components keep their own shapes: buttons, sheets, popovers, menus, search bars and grouped lists.
- Custom views take their radii from the design system's radius scale, matched to the platform. On iOS, cards are 18 and capsules are half their height.
- Message bubbles have outer corners of 18px. A corner that touches a neighbouring bubble from the same sender is 6px. Stacked bubbles sit 2px apart. A single bubble has a 6px tail corner on the sender's side.
- Inner elements are concentric. A photo inside a bubble is inset 3px, and where its corner meets the bubble's outer corner, its radius is the bubble radius minus 3 (15px). Other inner corners are 6 to 8px.
- Android follows the M3 Expressive shape scale and shapes (section 1.10).

### 1.6 Surfaces and shadows

- Surfaces are the platform's. On iOS, system components bring their own materials and Liquid Glass. The composer's field, attach (+) and send are Liquid Glass ([C145](decisions.md), reversing AD1-1/AD1-26's flat composer); the page's scroll edge effect fades the timeline out under the composer, so the glass diffuses tone, never readable words. Every control the app draws on iOS is Liquid Glass (§0 R-3, [C147](decisions.md)). Glass is never used for content (list rows, cards in a list, the timeline, bubbles) and never inside other glass, except for the controls of §0 R-3. The conversation's top bar lets the timeline run under it and fades it out under a gradient with a progressive blur (the system's soft scroll edge), never an opaque band (C147).
- Grouped lists are the platform's: inset grouped on iOS, M3 Expressive segmented list groups on Android (section 1.10). A group is lighter than the page it sits on, in light and dark, on both platforms, and inside sheets too (§0 R-1).
- The app draws no shadows, on custom views, cards or sheets (§0 R-9). System menus keep their own look ([C132](decisions.md)), and the iOS long-press preview drops its shadow where the system allows it. A modal overlay (a sheet, the reply sheet) dims what is behind it. The 2px rings on avatars and network badges are rings, not shadows.
- No plain white box with a hairline border. One exception: the Google sign-in button keeps a white fill and a 1px hairline, because that is Google's official artwork. It is a button, not a card, option, list or sheet.
- Android uses Material 3 surfaces with tonal elevation, where a raised surface is lighter than what it sits on (§0 R-1), and no glass (section 1.10).

### 1.7 Primary buttons

- On iOS, the primary button is the system prominent glass button (`glassProminent`) in the accent. It spans the layout margins and sits just above the home indicator safe area. No bar or card sits around it.
- Content scrolls under it with the platform's scroll edge effect.
- Each screen has one primary button, always drawn prominent (§0 R-4). A secondary action is the system glass button stacked above the primary, or a bar button.
- On iOS every other button the app draws is a flat inset-fill button too, in content as well: a row's Retry, Invite, Revoke or Clear, and any "text button" or "link control" that section 3 names in content (bar buttons are the system's own) (§0 R-3).
- A disabled button uses the system's disabled style.
- Close buttons in sheets and modal flows are the system close button (the Close symbol) in the sheet's bar, never a "Cancel" text button. System confirmations keep text buttons such as Cancel and Delete.
- On Android, the primary button is an M3 Expressive filled button in the primary colour, fully rounded, in the medium size, under the bottom action rule of section 1.10.

### 1.8 Icons

- Icons are SF Symbols on iOS and Material Symbols on Android, the closest symbol for each semantic name ([C132](decisions.md)). There is no Lucide icon and no hand-drawn SVG icon anywhere.
- Symbols take the platform's weights and sizes, and they scale with the text beside them. In bars, menus and context menus the system draws them.
- Screens name icons by semantic name, never by symbol. The mapping from each name to its SF Symbol and Material Symbol lives in one place, `packages/client/messenger/src/ui/icons.ts`. Its types come from the pinned symbol sets, so a misspelt or missing symbol is a type error. A new name takes the closest symbol on each platform.
- Linked apps show their real brand logos (WhatsApp, Instagram, Messenger), an exception to the symbol rule ([C137](decisions.md)). The logos are vector art in `src/ui/components/brandArt.ts`, drawn by `BrandLogo` in the brands' own colours: where the app is named (Settings, Link Apps, How It Works, Importing) and, small, in the 16px network badge on avatars.
- Illustrations are built from simple shapes and symbols.
- No emoji in the app's own UI. Reactions are the one exception: they are emoji, as WhatsApp shows them, on every network, and a reaction someone sends shows the emoji they used ([C135](decisions.md)). Icon-only buttons have an accessibility label, and decorative icons are hidden from screen readers.

### 1.9 Contrast and touch

- Text needs a contrast of at least 4.5:1 against its background.
- Do not put secondary or tertiary text on a tinted fill. Use the label colour there.
- Touch targets are at least 44pt on iOS and 48dp on Android. Every sheet, popover and menu can be dismissed without choosing an option.

### 1.10 Android: Material 3 Expressive

Android is Material 3 Expressive at Google's best practice, in the monochrome palette ([C135](decisions.md), [C137](decisions.md)). The values below are the ones in `material3` 1.5 (the version `@expo/ui` 57 ships, whose host draws in `MaterialExpressiveTheme`), and the kit in `packages/client/messenger/src/ui/` holds them in code (`theme/scale.ts`, `theme/expressive.ts`). Screens take them from the kit and never restate them.

**Components.** Use the Compose component from `@expo/ui` wherever it has one: buttons, icon buttons, toggle and segmented buttons, the FAB, checkboxes, radio buttons, switches, chips, text fields, the search bar, menus, dialogs, bottom sheets, snackbars, the loading indicator and progress indicators. `@expo/ui` has no top app bar, button group, split button or segmented list item, so the top app bar is the native stack's Material toolbar, and the kit draws button groups and segmented lists from M3 tokens. A Compose host must pass the seed colour (C135).

**Type.** The M3 type scale, in sp, so it follows the font size setting (Android scales sp non-linearly above 100%):

| Style | M3 style | Size / line | Weight | Used for |
| --- | --- | --- | --- | --- |
| `screenTitle` | headlineMedium | 28 / 36 | 400 | Every large title: the large top app bar, first-run and flow steps |
| `heading` | titleLarge | 22 / 28 | 400 | The small top app bar title, sheet and dialog headlines |
| `display` | displayLarge | 57 / 64 | 400 | One large number, such as the gift amount |
| `sectionHeader` | titleSmall | 14 / 20 | 500 | List section headers |
| `rowTitle` | bodyLarge | 16 / 24 | 400; strong 500 | List item headlines; a person's or chat's name is strong |
| `body` | bodyLarge | 16 / 24 | 400 | Body text |
| `supporting` | bodyMedium | 14 / 20 | 400 | Supporting text in list items, chat previews (onSurfaceVariant) |
| `button` | titleMedium | 16 / 24 | 500 | The medium (56 dp) button's label, the size of every bottom action |
| `smallButton` | labelLarge | 14 / 20 | 500 | Small buttons and chips |
| `caption` | bodySmall | 12 / 16 | 400 | Captions, group footers |
| `micro` | labelSmall | 11 / 16 | 500 | Badge numerals, trailing times |
| `tabLabel` | titleSmall | 14 / 20 | 500 | Segment labels |

Emphasis is the same size at weight 500 to 600 (M3's emphasized styles), never a larger size. A list's trailing text (a time, a count) is labelSmall or bodyMedium in onSurfaceVariant. The tab role labels pills and segments: Space filters are pills, not tabs (§0 R-7).

**Shape.** The M3 Expressive corner scale: extra small 4, small 8, medium 12, large 16, large increased 20, extra large 28, extra large increased 32, extra extra large 48, and full.

| Element | Shape (radius role) |
| --- | --- |
| Segmented list group | large (16) outside, extra small (4) between segments (`segmentOuter`, `segmentInner`) |
| Card, bubble group, inline group | large (16) (`card`) |
| Bottom sheet, dialog | extra large (28) at the top / all round (`sheet`) |
| Menu | Compose's Expressive menu draws its own shapes (large container, small item corners); the theme has no role for it |
| Buttons, icon buttons, the search field, chips and pills | full (`control`, `chip`); the FAB large (16) |
| Text field | extra small (4) (`field`) |

The expressive shapes (Material's `MaterialShapes`, drawn by `ExpressiveShape` from the official geometry) give the app character where M3 Expressive uses them: a person's avatar stays a circle; a group chat's avatar is a 4-sided cookie; a Space's icon is a 9-sided cookie; a selected avatar in selection mode is the soft burst with a check; a hero icon (empty states, the first-run benefit list, the gift) sits in a 12-sided cookie or sunny shape. List leading icons sit in a circle. Shapes are never stretched, and a glyph inside one is centred on the shape's box.

**Spacing.** A 4 dp grid. Screen margins are 16 dp at compact width (24 dp from 600 dp). Inside a list item: 16 dp at the start and end, 12 dp between the leading element and the text, 10 dp above and below the text. Between segments of one group: 2 dp. Between groups: 24 dp (16 dp when the next group has a header, which adds its own space). A section header sits 16 dp in from the group's edge, with 8 dp below it. A bottom action sits 16 dp above the navigation bar.

**Colour roles.** Monochrome, no hue, no wallpaper colour:

| Role | Light | Dark | M3 role it stands for | Theme v1 token |
| --- | --- | --- | --- | --- |
| `surface.screen.base` | #EEEEEE | #000000 | surfaceContainer (light) | background, backgroundGrouped, backgroundList |
| `surface.screen.raised` | #FFFFFF | #1C1C1C | surfaceContainerLowest (light), surfaceContainer (dark) | card, cardGrouped, bubbleIn |
| `surface.screen.inset` | #E2E2E2 | #303030 | surfaceContainerHigh | muted, secondary, accent, floating |
| `surface.modal.base` | #EEEEEE | #1C1C1C | the sheet, dialog and menu container | popover |
| `surface.modal.raised` / `surface.modal.inset` | #FFFFFF / #E2E2E2 | #262626 / #383838 | groups and fields in a sheet | |
| `state.selected` | #D8D8D8 | #3A3A3A | tertiaryContainer | container |
| `text.primary` | #171717 | #EDEDED | onSurface | foreground |
| `text.secondary` | #4A4A4A | #A3A3A3 | onSurfaceVariant | mutedForeground |
| `text.tertiary` / `line.separator` | #737373 / #CACACA | #8A8A8A / #333333 | outline / outlineVariant | subtle / border |
| `accent.fill` / `text.onAccent` | #171717 / #FFFFFF | #EDEDED / #0A0A0A | primary / onPrimary | primary / primaryForeground |
| `status.destructive` | #BA1A1A | #FFB4AB | error | destructive |

A raised surface is lighter than what it sits on in light and dark, so in light the page is surfaceContainer and raised content surfaceContainerLowest, as Google's Settings draws it (§0 R-1); theme v1's grouped look is every page's now.

Compose controls compute the same roles from the seed through the patched `SchemeMonochrome`. Brand colours appear only in the linked apps' logos.

**Surfaces.** Tonal, not shadowed: a raised surface (a group, a card, an incoming bubble) is lighter than what it sits on, in light and dark (§0 R-1). The top app bar is surface and flat, with no shadow line. A large-title page collapses as M3's large top app bar does: once the large title has scrolled under the bar, the small title appears in it and the bar takes surfaceContainerHigh (the page already is surfaceContainer; in dark the raised step, #262626), so nothing is cut at an invisible edge (AD5-4). Menus keep M3's own look, with its level 2 shadow (§0 R-9). Sheets take the page tone with the extra large top corners, their groups lighter than them (§0 R-1), and the scrim at 32% dims what is behind them (§0 R-9). Nothing else draws a shadow or a hairline border, the FAB included.

**Motion.** The M3 Expressive motion scheme, which `MaterialExpressiveTheme` gives Compose controls. Movement of position or size uses spatial springs (default damping 0.8, stiffness 380; fast 0.6 / 800; slow 0.8 / 200), and colour and opacity use effects springs with no bounce (default 1.0 / 1600; fast 1.0 / 3800; slow 1.0 / 800). Views the kit animates itself use the same springs (`theme/expressive.ts`). Reduce motion swaps springs for a short fade.

**Lists.** Every list of rows is an M3 Expressive segmented list group: rows on a surface lighter than the page (§0 R-1), 2 dp apart, with the large outer and extra small inner corners, inside the screen margins, and no dividers. A row has a leading element (a 24 dp icon in a 40 dp circle, or a 40 dp avatar; 56 dp for the chat list), one to three lines (headline bodyLarge, or titleMedium for a person or chat; supporting text bodyMedium in onSurfaceVariant, one or two lines), and a trailing element (text in onSurfaceVariant, a chevron, a switch, a checkbox or a radio button). Heights are 56, 72 and 88 dp for one, two and three lines and grow with the text. A section header is titleSmall in onSurfaceVariant above its group, and a footer is bodySmall below it. The chat list keeps Google Messages' M3 Expressive container (DR-16; the owner kept it on 2026-10-21, C139): the top app bar, large title, search bar (§0 R-6) and Space pills (§0 R-7) sit on the page tone, and the chats sit in one lighter container (§0 R-1) with 28 dp top corners running to the bottom edge; rows are 72 dp or taller with 56 dp expressive avatars, separated by space. Round 3's chat-list comments are fixed in the details: the gap between title and pills, the search bar's height, the pills, and the row density.

**Bottom actions.** One rule for every screen with a bottom action (first run, flows, sheets): the action sits on the page's own colour, with no band, no tonal shading, no shadow and no divider. It is an M3 Expressive filled button in the medium size (56 dp, label titleMedium), full width inside the 16 dp margins, 16 dp above the navigation bar; a secondary action is a text button stacked above it. Content scrolls behind the action area, which is opaque in the page colour; the list dissolves into it through a 24 dp fade of the page colour above its top edge, so no row is cut through by it (AD0-104), and the last content ends 16 dp above the button. Page dots and a terms line sit above the buttons in the same area.

**Sheets.** Every bottom sheet shows M3's drag handle: a 32 x 4 dp pill in onSurfaceVariant, centred in a 48 dp tall area at the top of the sheet. The native stack's form sheet draws none on Android, so the sheet's content starts with the kit's `SheetHandle`. A sheet route opens at one height, the screen less the status bar, so its handle never sits in the status bar and its content is laid out at the height it is seen at (the native sheet lays content out at its tallest detent and slides it down for a shorter one, which hid a centred empty state).

**Menus.** A menu that picks one option shows the selected item in tertiaryContainer with the medium shape and a leading check, and every item keeps the same leading space, so labels line up whether or not an item is selected. Items are 44 dp or taller, bodyLarge. Runs of items are one container with M3's divider between them, not a container each with a gap: separate groups cast their shadows on each other, creased between them and cut short at the edge.

**Icons.** Material Symbols at 24 dp (20 dp in dense controls), drawn centred in their box. Android icons are dp, not sp: they do not grow with the font size, as Material's own do, while the text and the touch target grow around them.

**Touch.** Every control has a 48 x 48 dp touch target, whatever its drawn size, and controls are at least 8 dp apart.

## 2. Wording

- Use "Space" for a paid group in all UI copy: titles, buttons, captions, settings, sheets and popovers. Examples: "New Space", "Your Space", "Spaces", "Remove from Space" ([C128](decisions.md), which replaces the UI wording in [C125](decisions.md)).
- Code, API and the other docs keep "group". This file uses "Space" only for UI strings.
- "Group" stays where it names a WhatsApp group chat: "WhatsApp group", "Group description", "Group permissions", "Exit group" and "Report group". These describe the source chat, not a Space.
- Free groups are gone. "All" is the only free view. There are no "Unread" or "Friends" views ([C125](decisions.md)).
- The action is "Link a chat app", and the count is "3 apps linked". The apps are WhatsApp, Instagram and Messenger. Never "Connect a network".
- Titles use Title Case, taken from the screens' own copy: "Choose Chats", "Space Details", "Importing Chats", "Get a Nudge". Body text, buttons, captions, section headers and dialog questions use sentence case.
- Memory wording: "Memories" is the set. "Remember this" creates one from a message. Owner chips read "Yours" or "Shared by Mei". A superseded memory reads "Replaced by" and the new text. A missing source reads "Deleted from the phone". A memory saved from a chat in a Space confirms "Saved to Family memories". A memory saved from a chat in no Space confirms "Saved to your memories".
- Sign-in is "Continue with Apple" and "Continue with Google". No email field, password field or "Already have an account?" appears anywhere ([C126](decisions.md)). Account deletion asks the user to "Confirm with Apple".
- The privacy line is used as written: "Your chat history stays on your phone. Chats you memorise are processed, then discarded." Privacy copy says only what the system does ([C136](decisions.md)): it never claims that messages never leave the phone.
- Copy is plain and short, with no marketing tone.

## 3. Screens and flows

Each section lists what the screen shows, what each control does, its states, and the screen files that show it. Icon names are the semantic names from section 1.8.

### 3.1 Chats

Screens: `Main.dc.html`. Android is in 3.12.

- Shows: the system bar with the person's avatar as the leading bar button, and the large title "Chats" ([C132](decisions.md)). The bar has no trailing button: Compose, which only started search, was removed by the owner (the v0.1 walkthrough of 2026-10-29, the C150 round). Under the title, the platform's search bar (§0 R-6), then the Spaces as pills: All, Family, Work (§0 R-7). Then the chat list, full width.
- On iOS the search field stays pinned under the bar while the rows scroll (the stacked field is visible at rest only that way), and the top of the page is the system's soft scroll edge: rows fade out under the bar and the field, and the fade follows the scroll a frame at a time, never staying where the large title was while the rows move (the owner's walkthrough of 2026-10-29). The page-tone band behind the field is placed from the list's scroll offset for this.
- Search opens as one motion, as in Mail and WhatsApp: the rows, the notices and the pills stay where they are, and the results fade in over them as the system bar changes; Cancel fades them out and the rows are as they were left. Nothing under the results jumps. The search field keeps its glass while the bar moves between pages (a push into a chat, the swipe back).
- There is no sidebar and no drawer. Spaces switch through the pills, by tapping a pill or by swiping the list sideways.
- Pills (§0 R-7): on both platforms a horizontally scrolling row of capsule pills under the search bar, with the selected pill filled in the accent; on Android the pills are M3 chips (section 3.12). There are no tabs and no segmented control. The row scrolls sideways to the screen edge.
- Each pill has an unread badge: an accent circle, at least 16px, with numerals in the opposite neutral, in the Micro style. The add button, with the New Space icon and the accessibility label "New Space", is the last pill of the row (§0 R-7).
- The search bar is the platform's one search look (§0 R-6; section 3.6), 48 dp tall on Android. It shows the placeholder "Search messages and memories".
- Chat row: the avatar is 52px, with the network badge at its bottom-right. The name uses row-title style and the preview uses row-preview style. A group preview starts with the sender's name. The time is a caption at the top-right. The unread badge is an accent pill of at least 22px with 13px semibold numerals in the opposite neutral, at the bottom-right.
- When two accounts of one network are linked, the row names the account. The mock does not draw this.
- Controls: the avatar opens Settings (`Settings.dc.html`). A pill tap or swipe switches the list. The add button opens `NewWorkspace0.dc.html`. The search bar opens search (`Search.dc.html`) in place. A chat row opens `Conversation.dc.html`.
- States: pill selected or not. Each badge is the unread count of the chats in that view. All shows 9 chats, newest first. Family (badge 7) shows Mum, Tan family and Wei Jie Tan. Work (badge 1) shows Office — Q4 launch and Hafiz.

### 3.2 Conversation

Screens: `Conversation.dc.html`. Related: `ChatSearch.dc.html`, `ChatSettings.dc.html`, `LongPress.dc.html`, `Suggestions.dc.html`, `SuggestionsCollapsed.dc.html`, `Sources.dc.html`.

- Header: the system bar. Its back button goes to Chats. Its title is a custom title view: the 36 group avatar beside the chat name, with "6 members" and the network badge under the name, so it fits the native bar's height. Tapping the title opens Chat settings. A Search bar button at the trailing side opens Search in chat. There is no kebab menu.
- Timeline: a date separator ("Today"). Incoming bubbles are a raised surface, white in light mode and lighter than the page behind them in both schemes (§0 R-1), with no border. Outgoing bubbles are the accent with text in the opposite neutral (near-black with white text in light mode, near-white with black text in dark mode), on the right. Bubbles are at most 78% of the screen wide, with padding 9px 13px. Time and status sit inside the bubble, bottom-right, at 11px.
- In a group, the sender's name sits above the first incoming bubble of a run, at 13px semibold in the secondary label, with the 36px avatar beside the run.
- A reply quote has a 3px bar in the secondary label and an accent-fill box with the quoted sender and a line of text.
- Photo: fills the message width (about 300px) with a 3px inset and a 4:3 frame on the neutral photo placeholder, with the Image icon. The time sits in a small translucent dark pill at the bottom-right.
- Memory sparkle: the Memory icon, inside the bubble at the top-right, on the sender-name line, or in the bubble's top-right corner when there is no name line. Nothing sits outside the bubble. One sparkle means one memory and two overlapping sparkles mean several. It is 14px, in the secondary label. Wei Jie's "Can someone pick up Ah Ma from the clinic at 11?" shows two. Mum's "Lunch at 12, bring the durian" shows one.
- Memory popover: tapping a sparkle opens the system popover anchored on the sparkle (iOS), with its arrow pointing at it. On Android the same content opens in an M3 menu or popup anchored on the sparkle. Tapping outside it closes it.
  - One memory: the memory text and its owner chip. Tapping the memory opens `Sources.dc.html` for it.
  - Several memories: the first in full, with the second fading out under a gradient. Below them is a "View all message memories…" row with the Chevron icon, which opens `Sources.dc.html`. Tapping a memory opens its sources.
  - The mock has no popover screen. This section sets the behaviour.
- Inline suggestion group ([C137](decisions.md)): under an incoming message that needs a reply, one opaque surface in the incoming bubble's colour (not glass) holds the message itself and two suggestions laid out as message list items, with no caption and no sparkle. It replaces the "Needs reply" pill.
  - When the message has a real reply, meaning an explicit reply link from the connector, a "Daniel already replied" row with its quote comes first, as in the reply sheet. The row uses the Reply icon.
  - The first suggestion is shown in full. Tapping its text, or its button, puts it in the composer as a reply to the message; nothing here sends (§0 R-3 quiet button, the Insert icon meaning "into the message field", round 3 R3-27). Sending is the composer's send.
  - The second suggestion looks the same (the same Insert glyph, solid) but dissolves into the group under one gradient that starts at its words' top and crosses them, readable at the top and the group's own tone at the row's bottom, at every text size ([C137](decisions.md), UL-74); tapping it fills the field like the first.
  - The group is hidden while the reply sheet is open for that message.
- Composer: floating above the keyboard, or above the home indicator safe area when the keyboard is down. It moves with the keyboard, and dragging the timeline down dismisses the keyboard interactively. On iOS its pieces are three separate glass shapes, the attach circle, the field and the send circle, 8 pt apart in one SwiftUI host and in no shared glass container ([C150](decisions.md), accepted by the art director in W4-COMPOSER-3): a container morphs its shapes to a new layout, which dragged the buttons off their line when the field collapsed on a send; the field grows and shrinks upward from the buttons' line on one spring, on the UI thread; on Android an M3 surface. From left to right: an attach button (Plus icon, accessibility label "Attach"), the text field (placeholder "Message", no icon inside it), and send (Send icon). There is no refine button in the composer ([C145](decisions.md)); refining a suggestion is the reply sheet's Ask field. Send is disabled until the field has text. Sending is always an explicit tap. There is no mic.
- Send states for an outgoing message:
  - Sending: the Sending icon in the bubble.
  - Sent: the Sent icon in the bubble.
  - Not sent · Retry: red #B42318 text under the bubble, with a Retry button. This state is retryable.
  - Couldn't send: the Failed icon in red, with the text "Couldn't send" in red, and no Retry button. This state is permanent.
  - Waiting for network: "Waiting for network · 1 queued" in #9A5B00, in the composer area.
- Reply context: while the user replies, the collapsed strip (section 3.4) is the only reply indicator; the composer draws no reply bar of its own ([C137](decisions.md)).
- Controls: the title chip goes to Chat settings. The search button goes to Chat search. A sparkle opens the memory popover. A long-press on a bubble opens the message menu (section 3.3). The mock links Wei Jie's bubble.
- States: send states; with and without the suggestion group; with and without a real reply; reply sheet open; offline.
- Swipe to reply ([C137](decisions.md), [C151](decisions.md)): dragging any message, the user's own included, from left to right anywhere on the screen starts a reply to it as WhatsApp does: the message is quoted in the reply strip above the composer and the field takes the keyboard, and no sheet opens (the AI reply sheet stays reachable from the inline suggestion group and the strip's own control, section 3.4; the orchestrator's decision under C150, 2026-10-29, the owner can revert). A haptic plays as it passes the threshold and the Reply arrow is revealed beside the message, at its leading edge, travelling with it. Going back is a drag from the far left edge only (the owner: "back action should only happen on the far edge, not mid screen"); a mid-screen drag is never back.
- Reactions at rest: a message with reactions shows a small capsule under its bubble, on the bubble's side: the emoji, with the total when more than one, on the raised surface. Its row reserves the capsule's height, so nothing overlaps.

### 3.3 Long-press menu

Screens: `LongPress.dc.html` (content reference).

- **iOS:** a long-press opens the message's menu ([C132](decisions.md), art director AD2-12). The page behind it is dimmed as the system's own menu dims it (black at 20% in light and 47% in dark, with no blur, measured against the system menu), and the pressed bubble is lifted from its place as a still copy in the bubble's own four corners (a tail corner stays tight) with no shadow; the bubble in the list is hidden while the menu is open, so the message is never drawn twice. The whole stack is inside the safe area, nothing over the bar, and it moves only as far as that takes. Top to bottom:
  1. **Reactions,** where the chat's source takes them: their own capsule in the menu card's frosted material (what lies under it reads as tone, never as words) directly above the lifted bubble, aligned to the lifted bubble's leading edge (trailing for the person's own messages), as the card below it is (AD4-2), with WhatsApp's six reaction emoji (👍 ❤️ 😂 😮 😢 🙏) on every network, the account's own reaction shown picked. A reaction someone sends shows the emoji they used. It is the same capsule as Android's reactions row, which sits above the selected bubble there.
  2. **The bubble.**
  3. **The menu,** a glass card the app draws in the system menu's look, directly below the bubble (the system opens a context menu only beside the preview it lifts itself, with the reactions inside it, so it cannot be placed under a preview of ours; checked on iOS 27). When the account has reacted, a "Remove reaction" item leads the actions. **Actions:** the ones the chat's source can carry out, each with its symbol: Reply, Forward, Copy, Message info, Remember this (Memory symbol), and Star or Unstar. **Memories:** a section titled "Memories" with one item per memory (a line of its text and its owner), then "View all message memories…" when there are more.
- **Android:** a long-press selects the message (selection mode), highlighted in the conversation.
  - The selected row is grey to the screen edges, with a checkbox at its left ([C137](decisions.md)).
  - The top app bar shows a close action, the number selected, and Copy, Forward and Remember this (a cloud symbol) as actions. A Memories action opens the message's memories in a bottom sheet, and the overflow menu holds the rest, Reply first: Reply, Message info, Select text, Star or Unstar.
  - The reactions sit in an M3 surface above the selected bubble.
  - Back, or tapping outside the selection, ends it.
- Controls:
  - Reply opens `Suggestions.dc.html`.
  - Forward opens "Forward To", a list of chats with the platform's search bar. Message info opens the message's details as a native list.
  - Remember this queues a memory from this message and confirms "Saved to Family memories" for a chat in a Space, or "Saved to your memories" for a chat in no Space, with Undo. Undo cancels the new memory. On iOS the confirmation is a short notice above the composer; on Android it is a Snackbar.
  - A memory item opens `Sources.dc.html`.
  - Tapping outside the menu, or ending selection mode, returns to the conversation.
- States: default; reacted, with Remove Reaction; saved, with the Undo confirmation; starred. The mock lists two memories for Wei Jie's message.

### 3.4 Reply sheet and collapsed strip

Screens: `Suggestions.dc.html` (expanded) and `SuggestionsCollapsed.dc.html` (collapsed).

- The reply sheet has two states ([C137](decisions.md)). Expanded, it takes over from the inline group: a panel in the composer's layer with a drag handle, above the composer, which stays visible, and it follows the keyboard. It dims what is behind it and draws no shadow (§0 R-9). It is drawn by the app, since the platform sheets open in their own window over the composer (DR-05). Collapsed, it is a strip: an ordinary row above the composer.
- Expanded content, top to bottom: a title ("Reply", centred on iOS, as every sheet has one, AD1-32); then
  1. The target message, attached at the top of the sheet.
  2. A real reply row, when one exists: the Reply icon, "Daniel already replied", and Daniel's reply in a small quote. There is no caption.
  3. A divider.
  4. Three suggestions as rows. A memory line under a suggestion ("From 2 memories · Family", with the Memory icon) opens `Sources.dc.html`.
  5. An "Ask…" input at the bottom of the sheet. Typing refreshes the suggestions after a short pause (`ASK_PAUSE_MS`, 600 ms); a newer ask cancels the earlier one; there is no Refine button.
- Controls:
  - Tapping a suggestion fills the composer and shrinks the sheet into the strip. It never sends.
  - Dragging the handle or the attached message down about 300 pt, a flick, scrolling the timeline about 300 pt, or a tap on the handle or the attached message shrinks the sheet into the strip and brings the inline group back. Android Back does the same.
  - Tapping the strip expands the sheet again; closing the strip, or sending, ends the reply.
- Collapsed strip: the only reply indicator. A row above the composer, with the Reply icon at the left, the message clone (up to two lines, then an ellipsis), a capsule holding the Memory icon and the number "3" only, and the Expand icon at the right. A reply to a message with no suggestions shows the same strip without the capsule and chevron.
- States: expanded or collapsed; asking; a suggestion picked, with the composer filled.

### 3.5 Chat settings

Screens: `ChatSettings.dc.html`.

- Header: the system bar, whose back button goes to Conversation. Under it, a 96 group avatar, "Tan family", the WhatsApp badge, and "6 members".
- Action row: Search, Mute and Open in app, as three round platform buttons with labels underneath.
  - Search (Search icon) opens Chat search (`ChatSearch.dc.html`).
  - Mute (Mute icon) toggles notifications for the chat. The label reads "Unmute" when muted, and the icon becomes Notifications.
  - Open in app (Open in app icon) opens the chat in WhatsApp. It appears only where the connector supports it. Without support, the row holds Search and Mute.
- Lists are the platform's grouped lists (section 1.6), with sentence-case headers. Confirmations are the system's alerts. In order:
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

- Shows: the platform's search ([C132](decisions.md)). On iOS, the Chats search bar activates in place and the results replace the list; cancelling returns to Chats. On Android, the same 48 dp search field activates in place, with a back arrow in the field, and the results replace the list; back returns to Chats (§0 R-6). The sort menu sits at the top of the results on both platforms, because iOS hides bar buttons while search is active.
- Field: the platform's field, with the placeholder "Search messages and memories" and its own clear button.
- Scopes: All, Messages, Memories, in the platform's scope control (a segmented control under the search bar on iOS, segmented buttons on Android).
- Sort: a Sort button that opens the platform's menu: Relevance, Newest first, Oldest first. The menu marks the choice with a checkmark.
- Empty query: a "Recent searches" section (clinic, satay, Court 3, Deck v3, rent reminder), with 8 to 12px more space above and below and between rows, then "View all recent searches…". Then "Memories", captioned "Newest memories".
- Query, All scope:
  - "Messages on this phone": three results, each with the avatar, chat name, time and a one-line snippet. Tapping one opens Conversation. "View all messages…" switches the scope to Messages.
  - "Memories": two results. "View all memories…" switches the scope to Memories.
- Memory row: the memory text; an owner chip ("Yours" or "Shared by Mei"); a source line with the network badge, chat name and date ("Tan family · 12 Oct"); the Space name ("Family Space"); and a "2 sources" button that opens `Sources.dc.html`. A superseded memory is struck through, with "Replaced by" and the new text below it.
- Footer note: "Shared memories never include other members' messages."
- States: scope; sort menu open; empty query; query; superseded memory.

### 3.7 Search in one chat

Screens: `ChatSearch.dc.html`.

- The same search as section 3.6, scoped to one chat and shown over the conversation. On iOS the field holds a non-removable search token, "Tan family", before the query "clinic", where the search bar supports tokens; otherwise the placeholder names the chat ("Search Tan family").
- Scopes and sort behave as in Search. Results come only from that chat: two messages and three memories.
- Entry points: the search button in Conversation, the Search action in Chat settings, and the Memories row in Chat settings, which opens on the Memories scope.
- Controls: cancelling the search and message results go to Conversation. A memory row or "2 sources" goes to Sources.

### 3.8 Memory sources

Screens: `Sources.dc.html`.

- Shows: the platform's sheet over Search (half and full height), with the system close button in its bar, which goes back to Search.
- Top block: the memory text, its owner chip, the Space and date ("Family Space · 12 Oct"), and "Cited from 2 messages".
- Source rows, in a grouped list, each with the chat avatar, chat name, network badge, sender and date:
  - Own memory: a one-line quoted snippet of the cited message, and an "Open in chat" link to Conversation.
  - Shared memory (Mei's): no snippet. The text reads "Mei's message — only Mei can open it".
  - Missing source: "Deleted from the phone", with the Info icon, in secondary text.
- Footer: "Message text stays on the phone it was sent from. Only the memory is shared."
- Delete this memory: shown only for the user's own memory. A destructive button with the Delete icon. It opens the system confirmation, "Delete this memory?" with "It will no longer be used for suggestions." (Cancel, Delete). The result reads "Memory deleted", with "Back to search".
- Deleting a source invalidates every memory that cites that source, and only those.
- States: own or shared; a source deleted; confirming; deleted.

### 3.9 New Space and all plans

Screens: `NewWorkspace0.dc.html` to `NewWorkspace4.dc.html`, and `Plans.dc.html`.

- The flow is its own stack, presented as a sheet on iOS and a full-screen modal on Android, so it can be dismissed the platform's way. Steps 1 to 4 share these rules: the system back button, a chevron only (§0 R-8), goes to the previous step, the title is the platform's large title, and a "Step n of 4" caption sits under it. Each step has the primary Continue (section 1.7).
- Step 0, "Create a Space": the system close button goes to Chats. An illustration built from overlapping chat bubbles and a Memory icon. Three benefit rows: "Share memories with family or teammates", "Better reply suggestions from what your Space knows", and "Only memories are kept, never your messages". Continue goes to step 1.
- Step 1, "Choose Chats":
  - "Search chats" is the platform's search bar for the list. It sits under the help text and above the "Select all chats" row (§0 R-6).
  - A strip of selected avatars sits under the step title, above the help text, the search bar and the list (§0 R-6). Tapping one removes that chat.
  - A "Select all chats" row with the caption "Includes chats you link later". Select all includes chats linked later.
  - Choosing chats is a multiple choice, so each row has a leading round check on iOS and a checkbox on Android (§0 R-5), and each row's subtitle gives its source and type ("WhatsApp group", "Instagram").
  - Rows are sorted by name under sentence-case letter headers. On iOS the list shows the system section index (A to Z and #), which can be dragged; on Android the letter headers stick to the top as the list scrolls.
  - Continue is disabled until one chat is picked. A callout (§0 R-10) reads "No chats selected yet. Pick at least one to continue." An empty search reads "No chats match your search."
- Step 2, "Space Details":
  - A large round icon picker with the Camera icon ("Add icon" and "Remove icon"). With no icon, the circle shows the first letter of the name.
  - A field labelled "Space name", with the helper "Members see this name. You can change it any time."
  - A callout under the field (§0 R-10): "To make memories, messages from these chats are processed on our servers and by OpenAI, then discarded. Only the memories are kept, and they're shared with the members you invite."
- Step 3, "Invite People":
  - "Skip" is a text button at the top right and goes to step 4.
  - A "Share invite link" row with the caption "Anyone with the link can ask to join". Its state reads "Ready to share once your Space is made". An "Invite by email" field.
  - A section headed "Suggested from your chats", with the caption "People you have chatted with recently on your linked chat apps." A "Don't see your contact?" row opens a callout (§0 R-10): "Only people you've messaged on WhatsApp, Instagram or Messenger appear here. You can also invite anyone by email or with the invite link."
  - Each person has an avatar, a name, "From WhatsApp" (or Instagram or Messenger) and an Invite button, which shows "Invited" when pressed.
- Step 4, "Your Space":
  - A header with the Space icon, its name ("Family") and "Your new Space · 3 chats".
  - A plan card: "Space", "[PRICE] / month", with features marked by the Check icon: shared memories across members; reply suggestions from shared memories; up to [N] members; 30-day recovery if you cancel.
  - Fine print: "Billed to you as the Space owner through the App Store. Cancel anytime."
  - "Not now" is a bar button that closes the flow without subscribing. "See all plans" is a text button that goes to All Plans.
  - Subscribe is the primary button. After a successful subscription it goes to Chats.
  - "Restore purchase" is a text button. Its result reads "No earlier purchase found for this Apple Account."
- All Plans (`Plans.dc.html`):
  - The platform's segmented control, "Monthly" or "Yearly · Save [X]%". It is state only.
  - Two cards, "Space" and "Space Plus", each with [PRICE] per period. Each lists up to [N] members, up to [N] memories and suggestions from shared memories. Space Plus adds "Refine any suggestion with a prompt". Choosing a plan is a single choice, so each card carries a radio (§0 R-5). The selected card has an accent ring.
  - The primary button reads "Continue with" and the plan name. "Restore purchase" sits above it as a plain text button. "Terms of Service" and "Privacy Policy" sit at the very bottom of the scrolling content.
  - Back goes to step 4. Continue goes to Chats.
- States: step validity; plan selected; period; restore result.

### 3.10 Settings

Screens: `Settings.dc.html`.

- Header: the system bar with the large title "Settings", whose back button goes to Chats. Profile row: the avatar, "Aisha Rahman", and "Signed in with Apple". There is no email.
- Sections, headed in sentence case: Chat apps, Devices, Notifications, Spaces, Storage and Privacy. Lists are the platform's grouped lists (an iOS inset grouped list, M3 list items on Android), and confirmations are the system's alerts.
- Chat apps: WhatsApp, Instagram and Messenger, each "Linked". A "Link a chat app" row goes to `FTUE04.dc.html`. The caption reads "3 apps linked. Your logins stay on this phone."
- Devices: "This phone (Pixel 8)", with a small neutral chip "This device" under the title. "iPhone 17", with "Last active 2h ago" and a Revoke button. Revoke asks "Revoke iPhone 17?" and "It will be signed out of your account." (Cancel, Revoke). The result reads "Signed out".
- Notifications:
  - A toggle, "Show sender and message preview", with the caption "Applies to this phone only. Your lock-screen settings still apply." The setting is per device and is not synced ([C123](decisions.md)).
  - Rule from [C123](decisions.md): while the app is open, a new message in another chat posts a normal notification with sound and vibration. The chat on screen stays quiet.
  - "Muted chats", with the value 2.
- Spaces: "Family" (Owner · 4 members) and "Work" (Member · 6 members), with the caption "Leaving a Space removes its shared memories from this phone." The Space detail screen is not drawn.
- Storage: "Photos and media", 84 MB, with a Clear button that sets it to 0 MB.
- Privacy: "Delete account" is destructive. Its sheet reads "Delete account?" and "Your account and the memories you own will be erased. This can't be undone.", with "Confirm with Apple" and Cancel. There is no password step ([C126](decisions.md)). The result reads "Account deleted", with the line "Deleting your account erases your memories and Space data. Your chats stay in WhatsApp, Instagram and Messenger."
- States: notifications on or off; devices revoked; account deletion.

### 3.11 First run

Screens: `FTUE01.dc.html` to `FTUE11.dc.html`, including the link sub-screens FTUE05c to FTUE05e (FTUE05b, Before You Switch, was removed by C137).

| File | Screen | Goes to |
| --- | --- | --- |
| FTUE01 | All Your Chats | FTUE02 (either button) |
| FTUE02 | How It Works, three pages | FTUE03 (Skip, or Continue on the last page) |
| FTUE03 | About You | FTUE04 |
| FTUE04 | Link Your Chat Apps | FTUE05 (WhatsApp), FTUE06 (Instagram), FTUE07 (Messenger), FTUE08 (Continue) |
| FTUE05 | Link WhatsApp, number | FTUE05c |
| FTUE05c | Enter This Code | FTUE05d (Open WhatsApp, iOS), FTUE04 (Continue once linked) |
| FTUE05d | iOS, code in the Dynamic Island | FTUE05c |
| FTUE05e | Android, the step guide in the picture-in-picture window | FTUE05c |
| FTUE06 | Link Instagram | FTUE08 (Continue), FTUE04 (Link another app) |
| FTUE07 | Link Messenger | FTUE08 (Continue), FTUE04 (Link another app) |
| FTUE08 | Importing Chats | FTUE09 |
| FTUE09 | Get a Nudge | FTUE10 (either button) |
| FTUE10 | First Space | NewWorkspace0 (Create Space), FTUE11 (Maybe later) |
| FTUE11 | You're All Set | Chats (Open my chats) |

- FTUE01 ([C137](decisions.md)): no bar; the logo with its wordmark in the middle of the page, and under it the terms line and the sign-in buttons. Two stacked buttons: "Continue with Apple" (black, white label) and "Continue with Google" (white with a 1px hairline, black label). The build uses each provider's official sign-in button artwork. A terms line links to the Terms of Service and Privacy Policy. Neither button asks for an email or password.
- FTUE02: three pages, "One Inbox", "Memories That Help" and "Private by Design", with a page indicator ("Page 1 of 3"). The last page's button reads Continue.
- FTUE03: "About You", with the subtitle "We filled in your name from Apple. Add a photo if you like." An optional photo circle with the Camera icon. The name field is filled from Apple. The helper reads "Your name is shown to people you invite to a Space." There is no email or password field.
- FTUE04: three rows, WhatsApp ("Phone number and a pairing code"), Instagram ("Sign in with Instagram") and Messenger ("Sign in with Facebook"). An app not yet linked is a row that is itself the button (a chevron on iOS), with an accessibility label such as "Link WhatsApp". A linked app shows "Linked" as the row's value. Continue is disabled until one app is linked, and then reads "Link an app to continue". The footnote reads "Your logins stay on this phone. You can link more apps any time in Settings."
- FTUE05 ([C137](decisions.md)): "Link WhatsApp" asks only for the number, in one joined field: the country code with its flag (Malaysia +60 by default, a searchable list) and the number, stored in E.164. The footnote reads "We only use your number to get your link code from WhatsApp. We never message your contacts."
- FTUE05c: on Android ([C137](decisions.md)) the page opens the FTUE05e guide window at once and points to it; "Continue in WhatsApp" is the main button, opens WhatsApp and moves the guide to its second step. The 8-character code, shown as K7Q2-9XMB, has a countdown "Expires in 2:41" and a copy icon that turns into a check. When the code expires, the screen offers "Get a new code". The short steps repeat. The status reads "Waiting for WhatsApp…", with the footnote "We move on as soon as the link goes through." There is no QR code anywhere. "Open WhatsApp" goes to FTUE05d on iOS. On Android it leaves the app with the picture-in-picture window open. On success the screen shows "WhatsApp linked" and "Your WhatsApp chats will start showing up in a moment.", with Continue.
- FTUE05d (iOS): the WhatsApp screen with the code in the Dynamic Island. The compact view shows the countdown. The expanded view shows telephone.computer, the code and "WhatsApp › Linked devices › Link with phone number instead". Tapping it returns to FTUE05c. On phones without a Dynamic Island, a notification-style card shows the code, the countdown and the steps.
- FTUE05e (Android, [C137](decisions.md)): a picture-in-picture slideshow over WhatsApp, one step per slide with a picture: open WhatsApp; tap your profile icon; tap Linked devices; tap Link a device; tap Link with phone number instead; type this code (the code). Back and Next are the window's picture-in-picture actions; "Return to app" replaces them once WhatsApp answers. The pictures are the owner's (placeholders until supplied). iOS guidance is DR-11's choice between a Live Activity and a video-per-step window (C138).
- FTUE06 and FTUE07: "Link Instagram" or "Link Messenger". The sign-in is the provider's own login page in a window inside the app, and the session stays on the phone ([C132](decisions.md)); the app never draws its own username and password form. The subtitle says the user signs in on the provider's own page, in a secure window, and comes back. Three facts: the sign-in opens in a secure window on this phone; only a sign-in token stays on this phone; "Memories come only from chats you choose", with the detail "Those chats are processed to make memories, then discarded." The primary button, "Continue with Instagram" (or Facebook), opens the secure sign-in. The consent sheet reads "telephone.computer is asking to link this account." It lists what the app can do: "Read your messages, on this phone" and "Send a message only when you tap Send". The button reads "Continue as aisha.r". Success reads "Instagram linked".
- FTUE08: "Importing Chats", with the subtitle "Newest chats first. You can start using the app while this runs." One native progress bar per app for the import onto the phone (C131), indeterminate until the total is known: conversations WhatsApp has sent, chats ready and messages loaded, with the phase (waiting for your phone, receiving, creating chats). The bar follows what WhatsApp has sent (its own progress) and the chats made from it, so it moves while chunks arrive, and chats appear in the list as they are made (C150). A chunk WhatsApp no longer has is asked for again; with no progress for a minute the screen says WhatsApp could not send part of the history and to keep WhatsApp open on the phone. It never waits on a Space or the server. When done, the title reads "History Imported", with a Done button. The footnote reads "Your chats are read on this phone. Memories appear as they are found." Continue is available during the import.
- FTUE09: "Get a Nudge". The body reads "We tell you when a message needs a reply, so nothing gets missed. Nothing else." An illustration shows the idea of a nudge. It does not imitate a system notification. The footnote reads "Sender names and message previews show on this phone only. You can turn them off in Settings." "Turn on notifications" shows the system permission prompt on both platforms, never a stand-in; iOS notifications work at release ([C132](decisions.md)). After a refusal, the page reads "Notifications are off for telephone.computer" and "Turn them on in Settings, or carry on without them. You can change this any time.", with a way to the system settings. "Not now" is the secondary button. Both go to FTUE10.
- FTUE10: "First Space", with the subtitle "A Space shares memories from chats you choose with family or teammates." A preview card for "Family" (3 chats, 4 members, two sample memories). The footnote reads "Not ready? Add a Space any time with the Plus icon after your Space pills." "Create Space" goes to `NewWorkspace0.dc.html`. "Maybe later" goes to FTUE11.
- FTUE11: "You're All Set", with three summary rows, each with the Check icon: "3 chat apps linked", "185 chats imported" and "Memories appear as we find them". "Open my chats" goes to Chats.
- Memory reading progress (C131): once a Space exists, its screen (under the status line) and FTUE11 show how many of the Space's messages have been read for memories ("1,240 of 18,000 messages read"). FTUE11 shows it only when a Space was created.
- Every first-run wait has a budget (C131). Past it, the screen replaces its spinner with the reason and the fix (Retry, Get a new code, "Keep WhatsApp open on your phone"), never an endless spinner.

### 3.12 Android differences

Screens: `AndroidChats.dc.html`.

- Every screen has an M3 version built from Material 3 components (Jetpack Compose through `@expo/ui`) wherever one exists: the top app bar, buttons, sheets, menus, dialogs, list items, the search bar, chips, segmented buttons, checkboxes, progress indicators and snackbars ([C132](decisions.md)). The mock draws only the chat list. The other Android screens have the same structure as the iOS screens (§0 R-12); the Material conventions live inside the kit's components.
- Top app bar: the large title "Chats" and an avatar icon button at the leading side, which opens Settings; no trailing action (the owner removed Compose, 2026-10-29, as on iOS in 3.1). On scroll it changes colour as M3 top app bars do.
- Search bar (§0 R-6): the same search field as on iOS, in its M3 form, 48 dp tall rather than M3's 56, under the large title and above the pills, with the placeholder "Search messages and memories". It becomes active in place (section 3.6).
- Space pills (§0 R-7): the same scrolling pills as iOS (All, Family, Work), as M3 chips under the search bar, switched by tap or by swiping the list (a pager). Each has the same badge as iOS. The add button is the last pill of the row, with the New Space icon and the accessibility label "New Space", and goes to `NewWorkspace0.dc.html`.
- List: M3 list items with no dividers and no disclosure chevrons, grouped as section 1.10 says. Avatars and badges match iOS in content; their shapes follow section 1.10.
- Memory popover on Android: the M3 menu or popup of section 3.2. Long-press: selection mode (section 3.3).
- Not on Android: no glass, no floating action button and no bottom navigation bar. Elevation is tone, not shadow (§0 R-1, R-9).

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

## 6. iOS: the iOS 27 design language and Liquid Glass

Written in DR-02 from [C132](decisions.md), [C135](decisions.md) and [C137](decisions.md), Apple's Human Interface Guidelines (Materials, Toolbars, Search fields, Sheets, Menus, Buttons, Lists and tables) and the iOS 27 changes Apple described at WWDC 2026. The product floor is iOS 26 and the app is built with the iOS 27 SDK. These are platform rules for every iOS screen; the per-screen review is DR-09's. Where this section and section 1 differ on iOS, this section wins.

### 6.1 What iOS 27 changes

- iOS 27 keeps Liquid Glass and refines it: glass diffuses busy content behind it more, has a darker edge and brighter highlights, and people choose how clear or tinted it is with a transparency setting. When content scrolls under floating bars, the system draws a uniform toolbar band at the top. Apps that use the system bars and glass get all of this without code. This is why the app draws no glass, blur or bar background of its own where a system component exists.
- An app built with the iOS 27 SDK must use the UIScene life cycle, or it does not launch. The app does this through `plugins/ios-scene-life-cycle.cjs`.
- Checked on the iOS 27 Simulator in DR-09: the back button keeps the previous screen's title beside the chevron, in a glass capsule (on large-title pages the app shows the chevron only, §0 R-8); grouped-list section headers are drawn as written, in sentence case, never in capitals; and a search field with the automatic placement goes into the bottom toolbar on iPhone. So every search on a list screen asks for the stacked placement under the title (section 6.9, §0 R-6).

### 6.2 Layers: where glass goes

- Glass is the control layer that floats over content: navigation bars, toolbars and their buttons, the search field, sheets, menus, popovers, alerts, the composer and the floating primary button. The system draws it for system components. Every button the app draws is glass too (§0 R-3).
- Content never uses glass: list rows, cards, message bubbles, the timeline, settings headers, empty states and illustrations. A button in content is not content in this sense: it is glass (§0 R-3). Content uses the page colours of section 1.2 and, where a quiet fill is needed, the app's greyscale fills (§0 R-2) or the standard materials.
- Custom glass is the composer and every control of §0 R-3 ([C147](decisions.md)). Draw it with SwiftUI through `@expo/ui` (`glassEffect` with `interactive`), so it reacts to touch and follows the transparency, Reduce Transparency and Increase Contrast settings. Neighbouring glass pieces that do not change size or place together sit in one `GlassEffectContainer`, so they merge and morph together; the composer's pieces do not (§3.2: its field grows and collapses while its buttons stay on their line, and a container would morph the buttons with it), so each is its own shape in one host. Never glass inside glass, and never a second glass layer on a sheet's own glass, except for the buttons of §0 R-3.
- Use the regular glass variant. The clear variant is only for controls over photos or video, such as the photo viewer.
- No custom shadows, borders or gradients on glass. The one gradient the owner asked for is the faded second suggestion ([C137](decisions.md)), drawn natively.

### 6.3 Navigation bar and titles

- Every pushed screen uses the system navigation bar: transparent, with content scrolling under it and the system's soft scroll edge effect in the page's tone, under a pinned search field as well (the field stays opaque). A large title collapses into the inline title as the page scrolls, and shows again whenever the page rests at its top. No bar background colour, no hairline and no tint (AD4-1, AD4-3, AD1-17).
- Top-level and long screens (Chats, Settings, Search results, a Space, first-run pages, the New Space steps) use the large title, which collapses into the inline title on scroll. Detail screens and sheets with short content use the inline title. Titles are Title Case and short (under about 15 characters where possible).
- The back button is the system's, with its long-press history menu. Never a custom back control or a "Back" text button. On every pushed page it is the chevron alone, without the previous title, at the system size (§0 R-8).
- A custom title view (the conversation's avatar, name and members) must fit the inline bar height at every text size and stay one tappable element with one accessibility label.

### 6.4 Toolbars and bar buttons

- Bar buttons are SF Symbols with no border and no tint: the system draws them in monochrome glass and groups neighbouring buttons into one capsule. Use a symbol rather than text, except for an action no symbol says (Edit, Skip, Not now).
- Keep a text button apart from a symbol button (a fixed spacer between them), so they do not read as one control. At most three groups on a bar.
- One primary action per bar at most, at the trailing side, in the `prominent` style, which tints it with the accent. Done and Save are prominent; Close and Cancel are not.
- Sheets and modal flows close with the system Close button (the xmark symbol) at the leading side, never a "Cancel" text button. A multi-step flow shows Close on the first step and Back on later steps, never both, and never Close, Back and Done together.
- Every icon-only button has an accessibility label.

### 6.5 Buttons

- The floating primary button is a prominent fill in the accent (section 1.7, §0 R-3), capsule, the large control size, inset to the layout margins, above the home indicator, with content fading under it: the area's container runs to the screen's bottom edge, so the system's scroll edge effect covers the strip under the buttons too. A secondary is the inset fill, stacked above it, or a bar button.
- Buttons inside content (a row's Link, Retry, Invite, Revoke) are Liquid Glass too, with the prominent tinted glass only for the screen's one primary (§0 R-3, R-4, [C147](decisions.md)).
- Disabled buttons use the system's disabled style; a button never hides its label to show it is disabled.
- A floating button always receives touches over a list: nothing (the search field, a toolbar, the list) may cover it or sit above it in hit testing.

### 6.6 Sheets

- Every resizable sheet shows the grabber and rests at system detents: medium (about half) and large. A sheet that holds a task to finish (New Space, sign-in) uses only the large detent and still shows the grabber when it can be swiped away.
- At the medium detent the system draws the sheet as inset floating glass with corners concentric to the screen; at the large detent it becomes opaque. The app adds no border or corner radius of its own, and no background except the page tone a sheet that holds groups takes so that its groups are lighter (§0 R-1).
- Every modal overlay dims what is behind it, the reply sheet and a message's memories included, and the app draws no shadow on it (§0 R-9).
- A sheet opened from a button may grow out of that button (the zoom transition from its source), where the library supports it.
- One sheet at a time. Opening something from a sheet replaces it or pushes inside it.

### 6.7 Menus, context menus and confirmations

- Every menu is the system menu: a pull-down from a bar button or a row, or a context menu on long press. Each item has its SF Symbol at the leading side, destructive items use the destructive role, and related items are grouped with separators or titled sections.
- A menu that picks one value (Sort: Relevance, Newest first, Oldest first) marks the picked item with the system checkmark (an item in the on state), never a custom glyph.
- A message's long press dims the page and lifts the bubble ([C132](decisions.md), AD2-12): the reactions are a capsule directly above it, the app's menu card (actions, then the Memories section) directly below it.
- Confirmations are the system alert or a confirmation dialog anchored to the control that asked. Destructive confirmations put the destructive button in the destructive role and keep Cancel.

### 6.8 Lists and forms

- Grouped screens (Settings, Chat settings, a Space, New Space steps) use the system inset grouped list on the grouped background, with section headers and footers from the list itself. Headers are sentence case, never small capitals.
- Rows use the system row layouts: a leading symbol or avatar, a title, an optional subtitle, and a trailing value, chevron, switch, radio or check. A row that navigates has the chevron; a row that toggles has the system switch (system green, [C135](decisions.md)), which toggles from the switch itself, not the row; a row that picks one option shows a radio, and a row that picks several shows a leading round check (§0 R-5).
- Leading symbols in a row sit in one fixed-width column so titles align, drawn in the label colour (hierarchical rendering) at the row title's text style, with no coloured tile ([C135](decisions.md)). Linked apps show their real brand logos ([C137](decisions.md)).
- Separators are the list's own, inset to the text. Swipe actions are the list's own.
- A long alphabetical list (Choose Chats) uses the system section index at the trailing edge, and trailing row accessories stay clear of it.
- The full-width chat list is a plain list on the page background, with separators inset to the text.

### 6.9 Search

- Search uses the system search field and its own Cancel and Clear.
- The Chats screen's search, the app's main search, sits at the top under the large title and above the Space pills (§0 R-6), not in the bottom toolbar, with the placeholder "Search messages and memories". Scopes are the search field's scope bar.
- Search that filters one list (Choose Chats, Forward To) is inline above that list (the stacked placement under the title), because it belongs to that list. In a picker it follows the picker's order (title, picked chats, help text, search, Select All, list), and it never goes into a bottom toolbar (§0 R-6).
- Search in one chat uses a search token for the chat where the field supports tokens (section 3.7).

### 6.10 SF Symbols

- Every icon is an SF Symbol from `src/ui/icons.ts`. Use the symbol's monochrome or hierarchical rendering in the label or secondary label colour; no multicolour symbols and no coloured backgrounds.
- On iOS a symbol is heavier than the words beside it: semibold beside regular words (an outline symbol one step up is still about 17% thinner than the letters' stems, AD3-1), bold beside semibold words; an SF Symbol at the text's own weight draws a hairline beside it (art director rounds 1 and 2, AD0-9, AD2-4). A standalone symbol (an icon button, a row's leading glyph) is medium. Symbols draw at their natural size, so a column of them reads as one size; only the plan glyphs beside the plan names (`person`, `person.2`, `briefcase`) are matched to one ink height (AD4-5, AD5-2). The content search field draws the bar's own magnifier: regular weight, 16.3 pt of ink in the 22 pt column (AD4-4). Its size follows the text's style, so it scales with Dynamic Type. Bars, menus and context menus size their symbols themselves.
- Use the filled variant only where the system does (a selected state, a badge); outlines elsewhere.
- Symbol animations (bounce, replace) only to confirm an action the person just took, and never when Reduce Motion is on.

### 6.11 Dynamic Type and touch

- All text uses the text styles of section 1.3 and scales from the smallest size to the largest accessibility size (AX5). Nothing truncates that the person needs to read: titles and body wrap; only previews and one-line metadata truncate with an ellipsis.
- Prose fills its measure, each line as full as it can be, and ties its last two words where the pair fits, so no word stands alone on its last line; where the tied pair would not fit, the text is set untied and balanced instead (message text included). Headings, labels and centred words always keep their last two words together and break into balanced lines; a clamped snippet (a chat's preview) fills its first line. A number keeps the unit of measure after it ("48 dp"), never the noun it counts ("10,000 messages" may part). Android breaks the same way (AD3-3, AD4-8, AD5-3, AD5-8).
- At the accessibility sizes, horizontal arrangements (row value beside title, buttons side by side, avatar beside two lines) stack vertically.
- Every control has at least a 44 × 44 pt hit area. A smaller visual keeps that hit area.
- Check each screen at the default size, at extra-extra-extra-large and at AX5, in light and dark.

### 6.12 Colour, appearance and motion

- System components keep system colours. The app's own colour choices follow section 1.2 and [C135](decisions.md): the neutral accent and neutral fills, no hue. No tint on bars.
- Light and dark follow the system. Glass follows the person's transparency setting, Reduce Transparency and Increase Contrast; custom glass must use the system API so it does too.
- Motion is the system's: push and pop, sheet and zoom transitions, large-title collapse. Custom animations respect Reduce Motion.
- Nothing visible moves when data arrives ([C145](decisions.md), taste T13): a tap pushes the destination within 100 ms; data-bound components draw skeletons at their final size under one synced shimmer, a loader shows only after 300 ms and stays at least 500 ms, and content replaces its skeleton by a cross-fade in place (`src/ui/feedback`). Skeletons are narrow ([C146](decisions.md)): content the phone has (a conversation's messages, a list's rows) shows at once, and only the parts still on their way (the latest uncached suggestions, an unread name or photo) draw a placeholder in their own slot; a page-wide skeleton only for a page with nothing on the phone yet.
