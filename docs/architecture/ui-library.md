# The messenger's UI library (RFC)

Status: proposed 2026-10-21 and queued for execution by [C139](../requirements/decisions.md) (the owner's
maintenance break). Revised the same day after an adversarial review. The owner's open choices are in §11;
everything else proceeds. Once a section is built it is binding architecture for `packages/client/messenger`, in the
same way as [target.md](target.md).

Evidence: nine read-only audits of 2026-10-21 in `docs/scratch/maintenance/audit/` (ignored folder): feedback and
root causes, kit inventory, three feature scans, logic and utilities, tokens and styling, platform specs with native
availability, and a WhatsApp teardown; plus the review of this RFC. Owner feedback: three review rounds (99, 37 and
59 comments) in `docs/scratch/design-review/`. The counting commands are in the appendix.

## 1. Why

The owner, after round 3: inconsistent components, irregular text sizes and colours, one-off UIs, and pages that do
the same thing differently. The audits confirm it and show it is getting worse:

- 44 of the 59 round-3 comments re-raise an earlier issue; 19 are the same ask again, a regression, or say "again"
  or "still". Comments about an inconsistent component grew from 22% of round 1 to 39% of round 3.
- Raised in all three rounds: search bars, icon sizes, buttons, titles and text, spacing, surfaces and shadows, sheets,
  selection marks, menus, Space tabs, the chats page, Forward and the invite page.
- One job, many builds: 10 kit button components plus at least 8 feature-built buttons; 7 search looks; 6 selection
  marks; 4 Android menu implementations; 3 sheet mechanisms; 5 ways to draw a page title on Android; 11 or more
  callout shapes; the chat row built 5 times; 7 date formatters; 9 copies of the paged-read hook; confirmations
  through 3 kit paths plus 14 raw `Alert.alert` calls.
- Values chosen per screen: icon sizes come from 5 sources with 13 distinct values (1 of 58 `<Icon>` sizes comes from
  the theme); about 130 styling constants live in feature files; 29 native text styles are typed by hand.
- Platform decided per screen: 124 to 164 iOS/Android branches (by the pattern counted) in 82 feature files, and 8
  per-platform feature files.
- Nothing checks any of it: ESLint and `scripts/guard.ts` have no styling rule; only a unit test bans hex colours. The
  UI catalogue shows 34 of the kit's 79 exports and none of the form or shell parts, and nothing runs it.

The control group: five problems never came back after round 1 or 2: dark-mode contrast, bottom shading, drag handles,
first-run spacing and row chevrons. Each was fixed once, in one shared place (ShellStack's navigator theme, the
kit's `BottomAction`, `SheetHandle`, `FirstRunPage`, the form row). Every class that recurs lacks that single owner.
This RFC gives every job one.

## 2. Root causes

| ID | Cause | Comments it explains | Fixed by |
| --- | --- | --- | --- |
| RC1 | The kit hands out values, not decisions. `Icon size` is a free number, `Text` is a generic role plus `strong` plus a colour, and gaps, titles and shadows are composed per screen. | ≈61 | Roles only (§5.5), templates own layout (§7.9), features cannot style (§9) |
| RC2 | One job has several implementations, and no component owns it: search, menus, selection marks, sheets, Space tabs, buttons with no emphasis scale, callouts. | ≈53 | One component per job (§7), the import allowlist makes forks impossible (§9) |
| RC3 | Platform differences live in feature code, and each platform was built by a different card, so the two drifted ("like iOS", "like Android"). The same kit prop renders on one platform and is ignored on the other (`FormRow`'s button icon). | ≈23 | Platform resolved inside the kit (§5.3), contract tests (§9.4), cards cover both platforms (§10) |
| RC4 | Each comment was fixed literally on the screen it was left on, and a unit test then pinned that screen's look. Commit `59369125` made Notifications' primary look like "Not now"; round 3 calls it a regression (R3-08). | 19 repeats | Comment triage to the owning component (§10.1), tests pin kit invariants (§9.5) |
| RC5 | ui.md prescribes things the owner rejects (Android cards darker than the page, a checkmark for single choice on iOS, search placed per screen type, menu and sheet shadows), so agents who follow it bring them back. | ≈17 | App rules written into ui.md the day the owner states them (§6, §10.4) |
| RC6 | The kit was frozen while the structure cards ran (DR-03…DR-07), so features built their own copies; 8 were never folded back and 4 more appeared later. | ≈9 | No freeze; a card that needs a variant adds it to the kit (§10.3) |
| P1 | Cards were cut per screen area and per platform; the only primitives card (DR-01) was Android-only. | | Cards per primitive, both platforms (§10.2) |
| P2 | Comment routing gave each comment to exactly one card, scoped to "the comments the list gives your card". | | Triage (§10.1) |
| P3 | No lint or guard rule covers UI code beyond hex colours. | | §9 |
| P4 | Visual review was per frame, by the agent that made the change, on the screens it changed; the catalogue was never captured. C124 kept cards off devices. | | Kit board, usage capture, device runs for this track (§10.5) |
| P5 | Unit tests pinned per-screen looks, not rules. | | §9.5 |
| P6 | Short time boxes rewarded patching the commented screen over fixing the owner. | | Card sizing (§10.6) |
| P7 | Owner preferences were applied to one screen and not written back as rules. | | §6, §10.4 |

## 3. Goals and non-goals

Goals:
1. Every UI job has exactly one owner in `src/ui`.
2. A feature screen contains no style, number, colour, platform branch, React Native control or native host. It
   composes kit components, lays them out with role-based layout props, and passes data.
3. Each component resolves its platform look inside itself, and every prop works on both platforms.
4. Every visual value is a named decision (a role), resolved per platform in the theme.
5. The owner's preferences are written down as app rules and implemented once.
6. The rules are mechanical (types, lint, suppressions ratchet, tests), not a review habit.
7. The catalogue is the specification and the review surface, captured on both platforms.
8. The helpers the kit and screens need come from one place (`src/lib`); the wider logic consolidation follows after
   round 4 (§8.2).

Non-goals: new product behaviour beyond what round 3 asks for; a web target; replacing expo-router, FlashList or
TanStack Query; pixel-diff tests in CI (the kit board serves review for now, §10.5).

## 4. Principles

1. **One job, one owner.** If two screens need the same thing, it is a kit component or a kit variant.
2. **Screens compose; they never style.** Styling decisions (sizes, gaps, colours, emphasis, platform look) live in
   the kit and the theme. Features cannot even reach the theme (§9.1).
3. **Platform lives in the kit.** Screens never ask which platform they run on. Where the platforms differ in structure
   (glass against tone, a system menu against selection mode), the difference is inside one component.
4. **Decisions, not values.** Components take roles (`size="row"`, `style="supporting"`, `gap="section"`), never
   numbers.
5. **Native first, from one named source per primitive** (§5.4): the system control where one exists, drawn from
   tokens where it does not. Native code lands once, early, in one build (UL-07).
6. **App rules beat platform defaults** where the owner has said so (§6), and nowhere else.
7. **Fix at the owner, recapture every user.** A fix to a component is checked on every screen that renders it.

## 5. Architecture

### 5.1 Folders and layers

```
packages/client/messenger/src/
  ui/
    theme/       roles only; the reference palette is private to this folder
    primitives/  Text, NativeText (+ nativeFont), Icon, Surface (+ SurfaceContext), Box, Stack, Touchable
    controls/    Button, IconButton, LinkText, bar actions, ActionArea, Chip, ChipBar, Switch, SegmentedControl
    lists/       RowContent (shared types), Row (virtualised), FormRow and FormSection (native), ListSection,
                 SelectionMark, PagedSection, ListStatus, EmptyState, LetterIndex
    fields/      TextField, MessageInput, SearchField, PhoneNumberField, AddressField
    overlays/    Menu, ContextMenu, InfoPopover, Sheet, dialogs (service), snackbar (service), InlineSnackbar
    identity/    Avatar, IconTile, HeroIcon, Badge, NetworkBadge, BrandLogo, SpaceIcon, ExpressiveShape
    feedback/    Callout, Progress, Spinner, StepProgress, PageDots
    screens/     ScreenHeader, ListScreen, FormScreen, FlowPage, SheetScreen, SelectionBar
    patterns/    ProfileHeader and ActionTiles, SelectableList and SelectedStrip, ChoiceCard, CodeDisplay,
                 IconList, SearchablePickerSheet, illustration parts
    domain/      app-specific visual components under kit rules, one subfolder per area:
                 chats/ (ChatRow), conversation/ (Bubble, Timeline shell with its keyboard area, ConversationHeader,
                 Composer, MediaViewer, inline suggestions), memories/ (MemoryRow)
    hooks/       useReducedMotion, useAnnounce, useNow, useBottomInset, useListDefaults
    catalogue/   one route per component, one registry per folder (§10.5)
    jobs.ts      job → component, used by the catalogue index
    index.ts     the only import path for features and routes
  lib/           (§8)
```

Dependency rule: `app/` and the `.tsx` files in `src/features/*/{screens,components}` import only from an allowlist
(§9.1): `src/ui/index.ts`, `src/lib/index.ts`, React, expo-router's navigation hooks and `Stack.Screen` options,
TanStack Query, the contracts packages, and their own feature's modules. `src/ui` may import `src/lib`; `src/lib`
imports nothing from `src/ui` or React Native views. Native UI sources (`@expo/ui/*`, the local modules,
react-native-screens header and search APIs, FlashList, gesture handler) are imported only inside
`src/ui`. `src/ui/index.ts` does not export `useTheme`, the platform or raw scales, so a screen cannot pick a token
even by mistake. `src/ui/components/Avatar.tsx`'s import from `features/media` moves to `lib/names.ts`.

Domain components hold no data fetching: features own data and hooks, and pass plain props in. Each `domain/`
subfolder is owned by its area's screen card (§12).

### 5.2 One vocabulary for props

| Concept | Prop | Values |
| --- | --- | --- |
| Visual weight of an action | `emphasis` | `primary`, `secondary`, `tertiary` |
| Semantic colour | `tone` | `default`, `destructive` (+ `warning`, `info` where a component needs them) |
| Size | `size` | named per component (`small`, `medium`, `large`; or roles such as `row`, `hero`) |
| Main text of a row | `title`, `subtitle` | |
| Text of a control | `label` | |
| Action | `onPress` | |
| Value change | `value`, `onChange(value)` | `selected` for choice state, everywhere |
| Busy and disabled | `busy`, `disabled` | |
| Layout in a parent | `layout` | roles only: `gap`, `margin` and `padding` from the spacing roles, `flex`, `align`; no numbers |
| Position in a group | `segment` | `{ index, count }` |
| Accessibility | `accessibilityLabel` | required for icon-only controls (typed) |

No component takes a colour value, a number for a visual size, or a prop that one platform ignores. A prop that is
genuinely platform-only is typed so (`ios?: { … }`) with the reason in its doc comment.

### 5.3 Platform resolution

Each component has one public file (`Button.tsx`) and, where the platforms differ, private renderers
(`Button.ios.tsx`, `Button.android.tsx`) chosen inside the facade. Only the facade is exported. Tests render both
renderers through the facade by setting the theme's platform, as they do today. Behaviour that differs by platform
in screens' logic (`.ts` files: store names, billing) reads values from `lib/platform` (`store.kind`) and copy from
`platformText({ ios, android })`, never a branch in a `.tsx` screen.

### 5.4 One native source per primitive

| Primitive | iOS 27 | Android (M3 Expressive) |
| --- | --- | --- |
| Bar and back | native-stack header and bar button items; system back (chevron only on large-title pages, §6 R-8) | native-stack toolbar (back, predictive back, actions), as ui.md §1.10 has it |
| Large title | the system large title | drawn by ScreenHeader in content (headlineMedium), collapsing into the toolbar title on scroll; the same role on every large-title page |
| Button | `@expo/ui` Button with `glassProminent` / `glass` and `controlSize` | `@expo/ui` Button family, sized from M3 Expressive tokens through the module (UL-07) |
| IconButton | glass circle Button | `@expo/ui` IconButton family, 40 dp in a 48 dp target |
| Icon | SF Symbol: 1em of the words beside it, or 22 pt on its own | Material Symbol: 1em of the words beside it (in sp, on the font curve), or 24 dp on its own |
| Search | native-stack header search, `placement: "stacked"` under the large title; in sheets, the sheet's own header search or SwiftUI `searchable` | one kit SearchField at 48 dp (spiked in UL-07; fallback field in the module) |
| Short lists and settings | `@expo/ui` Form and Section | the kit's segmented group (today's Compose renderer) |
| Long data lists | FlashList rows drawn from list tokens | FlashList rows drawn from list tokens |
| Choice | SF Symbol radio and round check in rows; Toggle | `@expo/ui` RadioButton, Checkbox, Switch |
| Chips | one SwiftUI host: a horizontal ScrollView of capsule buttons in a GlassEffectContainer (`scrollClipDisabled`) | `@expo/ui` FilterChip / AssistChip in one Compose row |
| Menu | system Menu | the Expressive menu in `modules/material-expressive`, extended with icons, checked items, destructive items and groups; the baseline `DropdownMenu` is retired |
| Message long press | system ContextMenu (preview shadow: §6 R-9) | selection mode with the SelectionBar, as today (C137) |
| Sheet | native-stack form sheet or `@expo/ui` BottomSheet, detents, grabber | `@expo/ui` ModalBottomSheet with the kit handle; scrim per §6 R-9 |
| Dialogs | system Alert and ConfirmationDialog | `@expo/ui` AlertDialog |
| Surface, card, callout | drawn from tokens (React Native) | drawn from tokens (React Native) |
| Progress | `@expo/ui` ProgressView | `@expo/ui` linear, circular and loading indicators |

All native additions land in one card before the primitives (UL-07): sized Expressive buttons, the Expressive menu's
items, the 48 dp search field spike, and a small iOS module only if the context-menu preview shadow can be removed
through UIKit's preview parameters. After UL-07 each platform has one dev client, Phase 1 cards are JavaScript only,
and any later native change is serialised by the orchestrator. `material3` stays at 1.5.0-alpha17 (pinned by
`@expo/ui` 57.0.23); UL-07 records whether 1.5.0-beta01 would be compatible, without upgrading.

### 5.5 Theme v2: roles only

Three layers, only the last two public: a reference palette (raw values per platform, private), semantic roles
(one name resolved per platform and scheme), and component roles (what a kit component reads, such as
`listRow.fill`). Theme v1's token names were removed in UL-30: a component reads the roles.

**Surface ladder, relative to its container.** A raised surface is lighter than what it sits on, in light and dark,
on both platforms (§6 R-1). `Surface` publishes its level through `SurfaceContext`; `raised` resolves one step above
the container it is in. There are two contexts with explicit pairs, pinned by a ladder test:

| Context | Base (page) | Raised (groups, cards, bubbles) | Inset (fields, quiet fills) |
| --- | --- | --- | --- |
| Screen, light | iOS #F2F2F2, Android #EEEEEE | #FFFFFF | #E2E2E2 |
| Screen, dark | #000000 | #1C1C1C | #303030 |
| Modal (sheets, dialogs, menus), light | iOS #F2F2F2, Android #EEEEEE (the sheet's own base) | #FFFFFF | #E2E2E2 |
| Modal, dark | #1C1C1C | #262626 | #383838 |

So a sheet that holds groups has the page tone with white groups in light mode, and lifts a step in dark mode, as
iOS's elevated system colours do. A full-bleed list page (the iOS chat list) uses `plain` (#FFFFFF / #000000) with no raised level under it. The
Android chat list keeps its rounded container: the page level with one raised container holding the chats (§11). The `page` / `grouped` list looks disappear. Final values are set in UL-02 against the
contrast tests.

Greys are pure greyscale on both platforms (§6 R-2): iOS loses the system's blue-tinted greys wherever the app picks
the colour (backgrounds, fills, secondary text, separators, the Form background). Bars, menus, alerts and the
keyboard keep the system's own materials.

**Type styles.** Features name a style, never a size, weight, SwiftUI text style or Compose typography. Each style
carries its React Native style, Dynamic Type ramp, and the matching SwiftUI and Compose style, so text inside native
hosts matches React Native text (`nativeFont(style)`).

| Style | iOS | Android | Use |
| --- | --- | --- | --- |
| `screenTitle` | Large Title 34/41 bold | headlineMedium 28/36 | every large title, flow steps included |
| `heading` | Title 2 22/28 semibold | titleLarge 22/28 | sheet and dialog headings |
| `display` | 60/72 bold (Large Title ramp) | displayLarge 57/64 | one big number (Gift) |
| `sectionHeader` | Title 3 20/25 bold | titleSmall 14/20 500 | list section headers |
| `rowTitle` | Body 17/22 | bodyLarge 16/24 | list item headline |
| `body` | Body 17/22 | bodyLarge 16/24 | prose |
| `supporting` | Subheadline 15/20 | bodyMedium 14/20 | previews, supporting text |
| `button` | Headline 17/22 semibold | labelLarge 14/20 500 (titleMedium in medium buttons) | labels the kit draws |
| `smallButton` | Subheadline 15/20 semibold | labelLarge 14/20 500 | small buttons and chips |
| `caption` | Footnote 13/18 | bodySmall 12/16 | captions, footers, times in rows |
| `micro` | Caption 2 11/13 semibold | labelSmall 11/16 500 | badges, times in bubbles |
| `tabLabel` | system | titleSmall 14/20 500 | segment labels |

Emphasis is `strong`, a weight variant of the same style (Body 17 semibold for a person or chat name, as WhatsApp
and today's chat row have it; titleMedium-weight on Android), never a different size. Secondary text is
`tone="secondary"` on a style, one way only.

**Size roles.** Icons come in two kinds (C142, §0 R-11). Beside words a glyph is 1em of the words' type style and
grows with them on both platforms (on Android on the system's non-linear font curve): the role is named for the style,
`body`, `supporting`, `caption`, `micro`, `button` (a labelled button's glyph) and `smallButton` (a small button's and a
chip's). On its own a glyph takes one standalone size per platform (22 pt iOS, 24 dp Android) that grows with the text
up to the compact cap: `iconButton` (icon-only and bar buttons, a field's action, a tile's glyph), `row` (a row's
leading symbol), `iconButtonSmall` (17 pt / 20 dp, in the small icon button's smaller circle) and `hero` (28 pt / 32 dp
in a 56 dp tile). A glyph inside an avatar and an illustration's glyph keep their size. `useNativeSymbol` and
`useNativeIcon` take a role too, so no size comes from outside the theme. Avatars: `chatRow` 52 / 56, `list` 40, `inline` 36, `header` 96, `strip` 52. Tiles: `row`, `hero`. Controls:
button heights per size, icon button 44 pt / 40 dp, field, search, chip 32. The 44 pt / 48 dp touch target is never
a visual size. The avatar ring takes its colour from `SurfaceContext`.

**Spacing and layout.** One scale (0, 2, 4, 6, 8, 12, 16, 20, 24, 32, 40) that only the kit reads, and named layout
roles that screens use through `layout` and `Stack gap`: `screenMargin` (the platform layout margin: on iPhone 16
for lists and 20 for titles at the default size, ui.md §1.4; Android 16, 24 dp from 600 dp),
`headerTitleToControl`, `headerControlGap`, `headerToList`, `rowPaddingV`, `rowLeadingGap`, `segmentGap`, `section`
(between groups), `item` (inside a group), `actionArea`, `fieldToList` (0: a field and the list it feeds are joined,
R3-53). The header roles are measured from the iOS system header on the Simulator in UL-07 and Android takes the same
numbers. No arithmetic on tokens outside the theme.

**Radius.** Roles, not numbers: `control` (capsule), `field`, `chip`, `card`, `segmentOuter` / `segmentInner`,
`sheet`, `menu`, `bubble` / `bubbleJoined`; `concentric()` is the only way to derive an inner radius. `Radii`,
`CORNER` and the second `segmentCorners` merge into one.

**Elevation.** No app-drawn shadows (§6 R-9). Native menus keep their own. Overlays separate by tone and, for modal
ones, `scrim.modal` (32%).

**Motion.** M3 springs and iOS system timing as roles; `useReducedMotion()` swaps motion for a fade. Animation
durations are roles; budgets and timeouts (`STEP_BUDGET_MS`) are not styling and stay where they are.

## 6. App rules: where the owner overrides the platform default

These are ui.md's §0 and are implemented once, in the theme or one component. R-3 and R-5 widen a single comment to
the whole app, so the Kit board shows them to the owner before screens migrate (§11).

| Rule | What | Owner's words | Owner |
| --- | --- | --- | --- |
| R-1 | A raised surface is lighter than what it sits on, both schemes, both platforms, sheets included | "make android light mode, lighter for elevated items… & darker on background, like ios" (R3-21, "again"); "should be lightest on light" (R3-35) | Surface ladder |
| R-2 | Pure greyscale greys wherever the app picks a colour, both platforms | "ensure this is a greyscale grey, not a tinted one, for the whole app design system" (R3-22) | theme palette |
| R-3 | Every button the app draws on iOS is Liquid Glass: the one primary `glassProminent`, the rest `glass`, in content too (a deliberate departure from the HIG's "glass only in the control layer") | "can we standardise all buttons on ios to be liquid glass elements?" (R3-03); round 1 "i thought a liquid glass button on white works?" | Button |
| R-4 | Each screen has one primary action, always drawn prominent | "why is this not a highlighted button anymore? it should be." (R3-08) | ActionArea |
| R-5 | Single choice is a radio on both platforms; multiple choice is a leading round check on iOS and a checkbox on Android. Rows and cards only: a menu's picked item keeps the system checkmark | "can we make this a radio instead of random checkmark?" (R3-54); "ios has that round check" (R3-57) | SelectionMark |
| R-6 | One search look per platform. On list screens it sits at the top under the title and above any filter pills; pickers follow SelectableList's order. Android's field is 48 dp (M3 says 56) | "can we unify all search bars to look the same" (R3-28, R3-44); "too tall" (R3-16); "above the tab bar" (R3-18, R3-29) | SearchField, ScreenHeader |
| R-7 | Filters such as Spaces are horizontally scrolling pills, with the add button as the last pill; no tabs or segmented control (swiping the list still switches Spaces; Monthly/Yearly stays a segmented control, it is not a filter). A selected pill takes the accent fill (C135), not the prominent glass of R-4 | R3-15 | ChipBar |
| R-8 | On pages with a large title, back is a chevron only, without the previous title, at the system size; pages with a centred title keep the system back | "make this just a "<" icon everywhere we do large titles… no need previous page title" (R3-01) | ScreenHeader |
| R-9 | No app-drawn shadows; modal overlays dim what is behind them. System menus keep their own look; the iOS long-press preview loses its shadow if UIKit allows it (UL-07), otherwise the owner chooses (§11) | "can we try no shadow" (R3-25); "remove the shadow… introduce the backdrop shading" (R3-26); R3-32 | Surface, Sheet, Menu, ContextMenu |
| R-10 | Explanations in flows sit in callouts | R3-06, R3-41, R3-48 | Callout |
| R-11 | Icons are sized by role per platform convention, never per screen | R3-01, R3-31, R3-38, R3-40, R3-49 | Icon |
| R-12 | Both platforms share each screen's structure; they differ only in platform conventions inside the kit | R3-36, R3-50, R3-53, R3-56 ("like android", "like ios") | every component |
| R-13 | A profile header has its actions as buttons under the photo, on both platforms | R3-36, R3-37 | ProfileHeader |

## 7. The components

"Replaces" lists what is deleted or folded when the component lands. Round-3 ids show which comments each one
answers at the root; the screen cards (§12) finish the rest, and the ledger maps all 59.

### 7.1 Primitives
- **Text** `textStyle` (named so, not `style`, which lint bans in screens), `tone` (`default`, `secondary`, `tertiary`,
  `destructive`, `onAccent`), `strong`, `align`, `lines`,
  `selectable`, `mono`. **NativeText** and `nativeFont(style)` for SwiftUI and Compose hosts. Replaces `tint`, 29
  hand-typed native text styles. (R3-11, R3-24, R3-37)
- **Icon** `name`, `size` (role), `tone`. Replaces numeric sizes, `ICON_SIZE`, `BAR_SYMBOL_SIZE`, `GLYPH` constants.
  (R3-01, R3-31, R3-38, R3-40, R3-49)
- **Surface** `level`, `shape`, `padding` (role), publishing `SurfaceContext`; **Box** and **Stack** (`direction`,
  `gap`, `align`, all roles) are the only layout a screen writes; **Touchable** owns pressed, disabled and busy state
  layers for every kit control (one disabled look). Replaces 4 shadow builds, `pressFeedback` in 22 feature files,
  4 disabled styles.

### 7.2 Controls
- **Button** `label`, `emphasis`, `tone`, `size`, `icon`, `busy`, `disabled`, `onPress`. iOS per R-3; Android filled,
  tonal and text with M3 Expressive sizes. Replaces PrimaryButton, SecondaryButton, PillButton, RowAction, the form
  row's EndButton, the account form's Action. (R3-02, R3-03, R3-04, R3-08)
- **IconButton** `icon`, `accessibilityLabel`, `emphasis`, `size`; a menu trigger form arrives with Menu (UL-14).
  Replaces GlassIconButton, both SendButtons, AvatarButton (×2), ComposerView's BarButton, the raw Compose icon
  buttons. (R3-27, R3-31)
- **LinkText** inline links in prose with a 44 pt / 48 dp target. Replaces LegalLinks' and MessageText's link drawing.
- **Bar actions** `useBarActions({ leading, trailing, menu })` with the back rule (R-8), a close preset and a toolbar
  menu that handles the iOS direct-children rule. Replaces useBarButton, useBarTextButton, HeaderBar, StepFrame's
  close and overflow, MetaSignInWindow's bar.
- **ActionArea** one `primary` and optional `secondary`, primary always prominent (R-4); owns its inset through
  context. Replaces BottomAction, ActionStack, BottomDock, NotificationsPage's fork. (R3-08)
- **Chip** `label`, `icon`, `selected`, `tone`, `onPress`, `onRemove`; **ChipBar** `items`, `selected`, `onChange`,
  `add` (the last pill, R-7). Replaces TabCarousel, SpaceTabs, SpaceSwitcherIos, SegmentedControl for Spaces,
  Chip's label-only form, SourcesChip, AttachmentChip, TimePill. (R3-15, R3-58)

### 7.3 Lists
- **RowContent** the typed core both row renderers share: `leading` (`avatar`, `icon`, `tile`, `logo`), `title`,
  `subtitle`, `selection` (one slot the kit places per R-5, never chosen by a screen), `trailing` (`value`, `chevron`,
  `switch`, `button`, `badge`, `progress`), `tone`. No `custom` slot: a new trailing kind is added to the kit by name.
- **Row** the virtualised renderer for FlashList, with `density` (`chat`, `contact`, `setting`), `lines`, `swipe` and
  `onPress`. **FormRow** and **FormSection** the native renderer for short groups and settings. Each is typed with
  only the slots it renders and has its own contract test. Replaces PlainRow, ListSegment, ToggleRow, FormNavRow,
  FormChoiceRow, FormToggle, and feature rows (ChatChoice, ForwardChoice, ChooserItemView's rows, MessageResultRow,
  SourceRow's box, SpaceRow ×2, AddressRow, OptionRow, SelectedRow, FilledRow).
- **ListSection** `title`, `footer`, one look in both renderers; one segment model.
- **SelectionMark** `kind` (`single`, `multi`), `selected`; drawn and placed per R-5. Replaces SelectMark, PickMark,
  SelectAllCheck, FormRow's `selected`, FormChoiceRow, Checkbox and Radio. (R3-54, R3-57)
- **PagedSection** loading, failed with retry, empty, and more (iOS on appear, Android a row) from `usePagedRead`.
  Replaces PagedRows, the paged groups in account (×4) and members lists (×2).
- **ListStatus**, **EmptyState** (icon, title, body, action; loading and failed variants). Replaces ListState,
  ChooserEmpty, SpaceNotice and 7 private Status views.

### 7.4 Fields
- **TextField** controlled: `label`, `value`, `onChange`, `kind`, `prefix`, `trailingAction`, `supporting`, `error`,
  `onSubmit`. Replaces FormField, FormTextField, EmailField, the Ask field's chrome, `fieldColors`.
- **MessageInput** the growing multi-line input for the composer and Ask.
- **SearchField** `value`, `onChange`, `placeholder`, `onSubmit`, `onCancel`, `placement` (`header`, `inSheet`,
  `inPicker`). One look per platform (R-6). Active state, both platforms: the title and pills give way to results, a
  cancel (iOS) or back arrow in the field (Android) leaves search. Replaces SearchField, NativeSearchBar,
  ForwardSearchBar, SearchBarButton, SpaceScreen's bare search bar, the country sheet's search, `searchBarColors`.
  (R3-16, R3-17, R3-18, R3-19, R3-28, R3-29, R3-44)
- **AddressField** a TextField with an add action over its joined list of removable entries (R3-53);
  **PhoneNumberField** on TextField with the country picker (SearchablePickerSheet).

### 7.5 Overlays and services
- **Menu** `trigger`, `items { key, label, icon, selected, tone, group }`, `selection` (`none`, `single`).
  OverflowMenu and SelectMenu become presets; IconButton gains its menu form here. Replaces ExpressiveMenuItems,
  AttachMenu's and SourcesMenu's raw menus. (R3-31, R3-32)
- **ContextMenu** the iOS message long-press menu (Android uses selection mode). (R3-25)
- **InfoPopover** a tappable (i) with a short explanation, for status marks that need one.
- **Sheet** `title` (on both platforms), `detents`, `onDismiss`, `scrim`, content slot; modal surface context; R-9.
  Replaces BottomSheet, MemoriesSheetView's two sheets, CountrySheet, SignInSheet's frame; the reply sheet keeps its
  own behaviour on Sheet's surface and scrim. (R3-24, R3-26, R3-34)
- **dialogs** `confirm`, `choose`, `tell`, `prompt`, mounted once at the root. Replaces ConfirmDialog used directly,
  ConfirmHost per screen, presentActions and tellOutcome, 13 confirmation factories and every `Alert.alert`.
- **snackbar** `notify(text, { action })`, mounted once; it sits above the keyboard. Replaces RememberRowView's two
  notices and the unused kit Snackbar.
- **InlineSnackbar** `text`, `action`: the same notice form in the page's flow, for something that holds (the composer's
  wait for the network: C145, T17, UL-75). Android's M3 snackbar on the inverse surface held open (no timer), iOS's glass
  capsule; no glyph, the action its one trailing label. The composer draws its `warning` notices with it and its
  `destructive` ones as callouts.

### 7.6 Identity
- **Avatar** `size` role, `badge` (network, at the corner), `removable`, `addBadge` (the (+) of R3-47), ring from
  `SurfaceContext`. **IconTile** and **HeroIcon** with size roles and the hero shape on both platforms. **Badge**
  counts only. Replaces RemovableAvatar, ProfileAvatar, RowAvatar, SenderAvatar, ProfilePhoto's hand-drawn (+),
  11 `AVATAR` constants. (R3-39, R3-40, R3-47, R3-49)

### 7.7 Feedback
- **Callout** `tone`, `icon`, `title`, `body`, `action`, `media` (a demo slot, R3-06). Replaces ChatsNotices,
  NoticePill, HistoryNotice, SpaceHistoryNotice, SpaceBannersView, PlainNote, the pairing page's Notice and
  PointerSection, Explanation and its sibling shapes. (R3-06, R3-41, R3-48)
- **Progress**, **Spinner** (`size`, `label`), **StepProgress** (one look, used by FlowPage). Replaces ProgressBar,
  FormProgress, Loading, ActivityLabel, StepHeading and both StepProgressSections. (R3-45)

### 7.8 Patterns
- **ProfileHeader** photo, name, subtitle, and **ActionTiles** under it (R-13). Replaces HeaderBlock, HeaderActions,
  HeaderBar. (R3-36, R3-37, R3-38)
- **SelectableList** in this order: step title, the picked strip (pinned, outside the scrolling list), help text under
  it, search, Select All, the list, then the bottom action; `max` picks. Shared by Choose Chats, Forward and the Space's
  shared chats. (R3-19, R3-20, R3-42, R3-43, R3-57)
- **ChoiceCard** a selectable card with icon, title, price, bullet list and radio. Used by the plan pages. (R3-50,
  R3-54, R3-55, R3-56)
- **CodeDisplay** value, copy with "copied" feedback, countdown, padded by its container. (R3-05)
- **IconList / BulletList** benefits and plan features. Replaces WelcomeView's Benefit, AllSetPage's list,
  PlanHero's Feature, `planBullets` strings.
- **SearchablePickerSheet** a sheet with SearchField `inSheet` and a list of single choices (countries). A pick
  asked from a native form (`pickers.pick`) draws in the dialog host, beside the dialog.
- **Illustration parts** ArtParts moves into the kit; SpaceIllustration and GiftArt are rebuilt on it.

### 7.9 Screen templates
- **ScreenHeader** the one header stack: bar → large title → search → pill bar → content, with the layout roles of
  §5.5, on both platforms. (R3-12, R3-13, R3-14, R3-17, R3-18, R3-29)
- **ListScreen**, **FormScreen**, **SheetScreen** own their surface context, safe areas, bottom inset and ActionArea.
- **FlowPage** one template for first-run and new-Space steps: header, title, subtitle, illustration, step progress,
  content, ActionArea. Replaces FirstRunPage, StepFrame and the hand-rolled ScrollViews in GiftView and WelcomeView.
  (R3-05, R3-09, R3-11, R3-45, R3-46)
- **SelectionBar** the Android contextual bar in selection mode, and the iOS selection toolbar.
- Titles still come from today's route registries; one route table is part of the logic work after round 4 (§8.2).

### 7.10 Domain components
Visual components only this app has, under kit rules (roles, both platforms, catalogue pages with sample data):
ChatRow (a Row configuration with the chat density), Bubble, the Timeline shell (FlashList setup, the keyboard
gesture area, the lift), ConversationHeader (avatar and title in the bar), Composer, the inline suggestions group,
MediaViewer (zoom), MemoryRow (one, for search, sources and the memory sheet). Features keep their data and logic.

## 8. Shared logic (`src/lib`)

### 8.1 Now (what the kit and screens need)

| Module | API | Replaces |
| --- | --- | --- |
| `query/usePagedRead` | `usePagedRead(options, { pick, drain, resetOn })` → `{ items, state, hasMore, loadMore, retry }` | 9 paged-read hooks, 5 drains, 4 resets, 7 state vocabularies |
| `format/*` | `formatDay`, `formatClock`, `formatRelativeDay`, `plural`, `countText`, `compact`, `bytesText`, `badgeCap` | 7 date formatters, 21 inline plurals, 2 `sizeText`, 2 badge caps |
| `names`, `network` | `chatTitle`, `senderLabel`, `initials`, `NETWORKS`, `networkLabel`, `matchesQuery` | 2 `chatTitle`, 11 inline fallbacks, 3 label tables, 2 search-filter rules |
| `copy/*` | shared sentences (session ended, try again, could not reach, reading…) | 18 "Try again" literals and repeated messages |
| `platform/*` | `haptic.*`, `copyText`, `shareText`, `shareFile`, `PLATFORM`, `store`, `platformText` | haptics in a feature folder, 3 share paths, 2 clipboard sites, platform branches in screens |

Existing modules stay where they are and are not duplicated: `src/api/query.ts`, `src/api/routes.ts` (API routes),
`src/timers.ts`, `src/api/foreground.ts`.

### 8.2 After round 4 (the logic track)
Query keys and client defaults, `useAccountMutation`, `readyAccountOf`, `callRoute` and one `SessionError`,
`reportError`, `useNames`, `createStore`, `pickset`, `defineFlow`, `mergeStreams`, native scope helpers, and one
navigation route table (titles, bar styles, typed params, `href` builders). The audit's rule breaks are fixed there
too: the swallowed rejections in `src/db/local.ts`, the unknown error mapped to null in `useSystemNotifications.ts`,
the `setInterval` ticker in `connections/clock.ts`; the bare `catch` in `src/connectors/runtime.ts` is a frozen legacy
file and waits for its M-task. These answer no owner comment and touch most `api.ts` files, so doing them during the
screen cards would only add conflicts.

## 9. Enforcement

### 9.1 Types first
`src/ui/index.ts` exports components and their prop types, nothing else: no theme, no platform, no scales. Layout
props accept roles only. A feature that wants a colour or a number has no way to name one.

### 9.2 Lint
Custom rules in `tooling/eslint/ui-*.mjs`, each with its own id so counts can be tracked per concern, applied to
`app/**` and the `.tsx` files in `src/features/*/{screens,components}`:
- `ui/allowed-imports`: only the allowlist of §5.1.
- `ui/no-style`: no `style` prop and no `StyleSheet`; layout through kit `layout` and `Stack` roles.
- `ui/no-platform-branch`: no `Platform`, no platform comparison, no `ios ? a : b`.
- `ui/no-native-ui`: no `Stack.SearchBar`, `Stack.Toolbar`, `Alert`.
- `ui/no-styling-constants`: no module-level styling constants (`SIZE`, `GLYPH`, `GAP`, `AVATAR` …).
Inside `src/ui` (outside `theme/`, the catalogue's sample data and the artwork, whose numbers are its drawing's
coordinates) `ui/kit-values` holds the kit to its theme from UL-30: no colour literal, no raw number on a styling
key (0 aside), and no value made by arithmetic on roles alone. A component places something relative to a
measurement (a safe-area inset, a width read from layout) with a role; a value no role gives becomes a role in
`theme/` with its reason.
The rules live in their own module, imported by `eslint.config.mjs` (398 lines today), so the config stays under the
size limit and the existing `no-restricted-syntax` block is untouched.

### 9.3 The ratchet
ESLint's bulk suppressions (`eslint-suppressions.json`, per file and per rule, `--prune-suppressions`) hold today's
violations. `scripts/guard.ts` extends its ratchet check so suppression counts never grow. New code is held to zero
from UL-03; each screen card prunes its files' suppressions. The orchestrator regenerates the file after each merge.

### 9.4 Kit contract tests
- Every component renders through its facade on both platforms, and every visual prop changes the output on both
  (behavioural props such as `onPress` and `accessibilityLabel` are checked by behaviour instead).
- Every export of `src/ui/index.ts` has a catalogue page.
- Theme: contrast pairs, the ladder in both contexts (R-1), greyscale (R-2), touch targets, Dynamic Type.

### 9.5 Tests pin rules, not screens
Kit tests pin invariants (an ActionArea has one primary, drawn prominent; a single choice is a radio). Screen tests
check structure and behaviour (which kit components with which data), not a look. Tests that pin one screen's look,
such as the notification buttons' sameness, are rewritten when their screen migrates.

### 9.6 The art director's pass (C142)
No UI reaches the owner until an Opus art director, which judges design only, has passed it: first the whole app at
once (contact sheets per platform and look, for consistency across screens), then each screen and kit page at full
size (precise details). Each finding names its owning kit component or theme role and is fixed there; the screens
are recaptured and reviewed again until it passes. Briefing: `docs/scratch/agents/ad-briefing.md`.

## 10. How the work is done (process)

### 10.1 Comment triage
Before any card, each comment is classified as token, component, pattern, screen layout, copy or behaviour, given its
owner, and the owner's users are listed by a script (`kit-usages.sh <Component>`, from imports). The fix goes to the
owner; the listed screens are recaptured at the phase's end.

### 10.2 Cards per primitive, both platforms
A primitive card is owned by one design engineer (Opus) for iOS and Android together, with the catalogue pages, both
renderers and the contract tests. Screen cards then consume the kit; they add no styling.

### 10.3 No kit freeze, clear ownership
Each kit folder (§5.1) has one writer at a time, named in the card. Shared files (`index.ts`, each folder's catalogue
registry, the suppressions file) take additive edits and are reconciled by the orchestrator at merge. Phase 0 ends
with every public prop type and a stub facade (UL-08), so Phase 1 cards build against stable types in parallel. A
screen card that needs a variant adds it to the kit in its own change, in the folder the orchestrator assigns, or
waits; it never builds a local copy.

### 10.4 Owner preferences become rules the same day
When the owner states a preference, the orchestrator adds it to ui.md §0 and names the token or component that
implements it, before any card acts on it.

### 10.5 Review surface
- **Devices for this track.** UL cards run the emulator and the Simulator for catalogue pages and the screens they
  change, under the owner's 2-minute loop instruction (C139), through `device.sh` (one slot per platform), with Metro
  per worktree on its own port against the shared dev client.
- **Kit board.** One catalogue route per component (`ui-catalogue/<component>`) shows every variant and state.
  `kit-shots.sh` captures them into a Kit section of the live board. A kit card's gate is its own pages on both
  platforms in light; dark and the largest text are captured at the phase's end.
- **Usage capture.** At the end of each phase, every screen that renders a changed component is captured in one
  batch, both platforms, light, dark and the largest text.
- **Both platforms before merge.** The orchestrator looks at both platforms' frames of a card's pages or screens
  before merging.
- **Pilot.** Chats migrates first, as soon as its parts exist, so the owner sees the new header stack, pills, search
  and rows early and the APIs meet a real screen before the rest.

### 10.6 Card size
A primitive card is sized for both platforms and every variant (a few hours, with check-ins every 30 minutes and a
deadline timer), not for one screen.

## 11. Owner choices

Taken as stated in round 3 (§6) unless the owner objects: R-1 to R-13. Shown on the Kit board for an explicit yes
before screens migrate: R-3 (glass buttons in content) and R-5 (every single choice a radio on iOS).

The owner's answers, 2026-10-21:
1. **Forward stays one chat at a time** ("keep one for now"): C130 stands; Forward gets SelectableList's look with a
   single pick.
2. **iOS pairing guide:** "i just want to see live activities & pip shown in the artefact/screenshots". DR-11 captures
   the existing pairing-code Live Activity on the Simulator and builds a working iOS picture-in-picture prototype of
   the guide (iOS has none today), both pushed to the board; the owner chooses after seeing them.
3. **iOS long-press shadow:** if UL-07 cannot remove it, the system context menu stays, shadow included.
4. **Android chats page keeps its rounded container** ("i like the rounded container… focus on the details"): R3-13
   is answered in the details (header spacing, search height, pills, row density), not by flattening the page.

## 12. Plan

The UI library track (C139) in plan064. Screen work outside it is paused until its screen card lands (DR-10 is
replaced by UL-31; DR-11 runs after UL-07 as a serialised native change; DR-12 waits).

| Phase | Cards | Order |
| --- | --- | --- |
| 0 Groundwork | UL-01 rules and docs; UL-02 theme v2; UL-03 lint and suppressions ratchet; UL-04 catalogue routes, Kit board, usage script; UL-05 helpers of §8.1; UL-07 native groundwork and dev clients; UL-08 kit skeleton (types and stub facades) | UL-01 first; UL-02, UL-04, UL-05, UL-07 in parallel; UL-08 after UL-02; UL-03 after UL-08 |
| 1a Wave A | UL-10 primitives; UL-11 controls; UL-12 lists; UL-13 fields and search; UL-15 identity and feedback; UL-16 screen templates | in parallel by folder after UL-08; UL-16 last |
| Pilot | UL-20 chats | after wave A |
| 1b Wave B | UL-14 overlays and services; UL-17 patterns | in parallel with the pilot |
| 2 Screens | UL-21 conversation and Forward; UL-22 search, sources and the memory sheet; UL-23 chat settings and settings; UL-24 first run, linking and pairing; UL-25 new Space, plans, invite and Space; UL-26 server: the account's sign-in providers | in parallel by feature folder, taking turns on the devices; UL-26 any time |
| 3 Lock-in | UL-30 suppressions to zero, aliases and dead kit removed, value rules inside the kit; UL-31 both platforms captured for round 4 | last |
| 4 After round 4 | UL-40 the logic track (§8.2) | after the owner's round-4 review |

Estimate (agent time, not promised): groundwork about a day, including the native build; wave A and the pilot about
a day and a half; wave B and the screens about two days; lock-in half a day. With two or three cards at once, about
five working days to round 4, with the Kit board from the end of groundwork and the pilot about halfway.

## 13. Risks

| Risk | Mitigation |
| --- | --- |
| A rewrite stalls with two kits half-alive | Strangler order: new kit beside deprecated aliases, suppressions per file, UL-30 deletes the old |
| Native changes collide across parallel cards | All native work in UL-07, one dev client per platform; later native changes serialised |
| Experimental Compose APIs (material3 alpha17) | Wrapped in `modules/material-expressive`, pinned |
| Device contention | Device lock, kit pages as the per-card gate, batched usage capture per phase |
| Shared-file conflicts (barrel, registries, suppressions) | Types-first skeleton, per-folder registries, orchestrator reconciles at merge |
| Moving domain components into the kit churns the conversation code | Done by the area's screen card, behaviour tests kept, one subfolder per area |
| Test churn (≈300–500 test lines pin theme values) | Rewritten in the card that changes the owner, never loosened |
| R-3 and R-5 go beyond what the owner meant | Shown on the Kit board for a yes before screens move; each lives in one component |

## 14. Ledger

[ui-library-ledger.md](../plans/ui-library-ledger.md) tracks the root causes, every duplicate cluster (its owner,
card and status) and every round-3 comment (its owner, cards and status). Executors update statuses there; the
plan064 ledger keeps its five-line entries.

## Appendix: counting commands

Run from `packages/client/messenger`. The audits used slightly different patterns for platform branches, hence the
124–164 range; from UL-03 the lint rules' suppression counts are the measure.

- Platform branches in features: `rg -c 'platform === "(ios|android)"|Platform\.OS|\bios\b ?\?|\bandroid\b ?\?' src/features app`
- Numeric icon sizes: `rg -U -o "<Icon\b[^>]*?size=\{[0-9]+\}" src app --glob '!**/catalogue/**'`
- Feature styling constants: `rg -n '^const [A-Z_]*(ICON|GLYPH|LOGO|AVATAR|TILE|BADGE)[A-Z_]* = [0-9]' src/features app`
- Direct pressables: `rg -l 'import \{[^}]*\bPressable\b[^}]*\} from "react-native"' src/features app`
- Raw alerts: `rg -n "Alert\.(alert|prompt)" src app --glob '!src/ui/**'`
- Native hosts in features: `rg -l "@expo/ui/(jetpack-compose|swift-ui)" src/features app`
- Catalogue coverage: for each `^export function [A-Z]` in `src/ui/{components,form,shell}`, `rg -q "\b$name\b" src/ui/catalogue`
