# UI library ledger

Tracks the work of the [UI library RFC](../architecture/ui-library.md) (C139). Executors change only the Status and
Commit columns; the orchestrator adds rows. Status: `open`, `doing`, `done` (with the commit that closed it),
`dropped` (with the reason in the plan064 ledger).

## Root causes

| ID | Cause (short) | Prevention | Cards | Status |
| --- | --- | --- | --- | --- |
| RC1 | Kit hands out values, not decisions | Roles only; templates own layout; lint | UL-02, UL-03, UL-10, UL-16 | done: roles `7f825b07`, primitives `d3fc55e3`, templates `58967b94`; kit value rule `f6a46eeb` |
| RC2 | One job, several implementations | One component per job; the import allowlist makes forks impossible | UL-03, UL-08, UL-10…UL-17 | done: one owner per job (jobs.ts, contract tests), import allowlist with suppressions empty `f04fa170`, old kit gone `93f0b2f7` |
| RC3 | Platform differences in features; platforms built by different cards | Platform inside the kit; contract tests; both-platform cards | UL-03, UL-10…UL-17 | done: `ui/no-platform-branch` in features with suppressions empty `f04fa170`, old kit gone `93f0b2f7` |
| RC4 | Comments fixed literally per screen; tests pinned the look | Triage to owner; tests pin kit invariants | UL-01, every card | open |
| RC5 | ui.md prescribes what the owner rejects | App rules in ui.md (R-1…R-13) | UL-01 | open |
| RC6 | Kit frozen, features forked | No freeze; variants go into the kit | UL-01 (plan rules) | open |
| P1 | Cards cut per screen and per platform | Cards per primitive, both platforms | UL track | open |
| P2 | One comment, one card, one screen | Triage table below | UL-01 | open |
| P3 | No UI lint or guard | ESLint rules, guard ratchet | UL-03 | done `2471100b` |
| P4 | Self-review of changed screens only | Kit board, usage capture, both platforms before merge, device lock | UL-01, UL-04, UL-07 | open |
| P5 | Tests pinned per-screen looks | Rewritten when their screen migrates | UL-20…UL-25 | open |
| P6 | Time boxes rewarded patches | Primitive-sized cards with check-ins | UL track | open |
| P7 | Owner preferences not written back | Same-day app rules | UL-01, standing | open |

## Duplicate clusters

| ID | Job | Today | Owner | Card | Status |
| --- | --- | --- | --- | --- | --- |
| DC-01 | Button | 10 kit components, 4 row-button variants, ≥8 feature forks | Button, ActionArea | UL-11 | done: kit `2cb72b7c`; every screen on it (suppressions empty `f04fa170`, old kit gone `93f0b2f7`) |
| DC-02 | Icon button | 8 builds (SendButton ×2, AvatarButton ×2, BarButton, AttachMenu, raw Compose, GlassIconButton) | IconButton | UL-11 | done: kit IconButton `2cb72b7c`, AvatarButtons gone `c5f1e36a`, SendButtons and AttachMenu `116a0b12`, GlassIconButton gone `93f0b2f7` |
| DC-03 | Bar actions and back | system back, useBarButton, useBarTextButton, HeaderBar, StepFrame close and menu, MetaSignInWindow bar, PageBar | bar actions, ScreenHeader | UL-11, UL-16 | done: useBarActions and the back rule `2cb72b7c`, ScreenHeader `58967b94`; suppressions empty `f04fa170`, old kit gone `93f0b2f7` |
| DC-04 | Search field | 6 builds in 5 components plus SpaceScreen's bare search | SearchField, ScreenHeader | UL-13, UL-16 | done: Chats and search `2f06fd38`, Forward `116a0b12`, Choose Chats `b9b558fa`, old SearchField gone `93f0b2f7` |
| DC-05 | Selection mark | SelectMark, PickMark, SelectAllCheck, FormRow selected, FormChoiceRow, Checkbox/Radio | SelectionMark | UL-12 | done: kit `30eb4992`; suppressions empty `f04fa170`, old kit gone `93f0b2f7` |
| DC-06 | List row | PlainRow, ListSegment, ToggleRow, FormRow, FormNavRow, FormChoiceRow, FormToggle and ≥15 feature rows | ListItem | UL-12 | done: kit `30eb4992`; suppressions empty `f04fa170`, old kit gone `93f0b2f7` |
| DC-07 | Chat row | ChatRow, ChatChoice, ForwardChoice, ChooserItemView (×2), MessageResultRow | ListItem `density="chat"` | UL-12, UL-20, UL-21 | done: chats `c5f1e36a`, search results `2f06fd38`, Forward `116a0b12`, Choose Chats `b9b558fa` |
| DC-08 | Paged section | PagedRows, Devices, Spaces, ChatApps, Members (×2) | PagedSection, usePagedRead | UL-05, UL-12 | done: settings and chat settings `299f4004`, Space members and links `b9b558fa` |
| DC-09 | List status and empty state | 11 status components, 7 private Status views | ListStatus, EmptyState | UL-12 | done: settings and chat settings `299f4004`, Spaces `b9b558fa`, old status views gone `93f0b2f7` |
| DC-10 | Callout and notice | ≥11 shapes (ChatsNotices, NoticePill, HistoryNotice, SpaceBannersView, PlainNote, pairing Notice …) | Callout | UL-15 | done: Callout `78f2750d`; Spaces' notes and banners `b9b558fa`; FormSection `callout` gone, FormBlock + Callout own it `93f0b2f7` |
| DC-11 | Menu | OverflowMenu (module), SelectMenu (drawn shadow), AttachMenu and SourcesMenu (baseline), long-press | Menu, ContextMenu | UL-14 | done: Menu `cfa72747`; AttachMenu `116a0b12`; SourcesMenu `2f06fd38`; ContextMenu on context-preview, iOS module compiled and checked on the Simulator `731033fa` |
| DC-12 | Sheet | form sheet, BottomSheet, ReplySheet, MemoriesSheetView ×2, CountrySheet, SignInSheet | Sheet | UL-14 | done: Sheet `cfa72747`; ReplySheet `116a0b12`, memory sheet `2f06fd38`, SignInSheet `299f4004`; old Sheet and BottomSheet gone `93f0b2f7` |
| DC-13 | Confirmation | ConfirmDialog, ConfirmHost, presentActions, 13 factories, 14 Alert.alert | dialogs | UL-14 | done: dialogs everywhere; ConfirmHost and presentActions gone, PickerHost folded into DialogHost `93f0b2f7` |
| DC-14 | Transient notice | kit Snackbar (unused; its Android native handler is missing on the dev client, UL-04), RememberRowView ×2 | snackbar | UL-14 | done: snackbar `cfa72747`, RememberRowView gone `116a0b12`, snackbar above the keyboard `24ee7d36` |
| DC-15 | Space switcher | TabCarousel, SpaceTabs, SpaceSwitcherIos | ChipBar | UL-11 | done `c5f1e36a`; TabCarousel deleted `93f0b2f7` |
| DC-16 | Chip | Chip, Badge label form, SourcesChip, AttachmentChip, TimePill, NoticePill | Chip | UL-11 | doing: Chip `2cb72b7c`; network-badge slot and feature chips later |
| DC-17 | Text field | FormField, FormTextField, EmailAddField ×2, EmailField, PhoneNumberField ×2, AskField | TextField, AddressField, PhoneNumberField | UL-13 | done: TextField, AddressField, PhoneNumberField `97386b9c`; suppressions empty `f04fa170`, old kit gone `93f0b2f7` |
| DC-18 | Progress | ProgressBar, FormProgress, Loading, ActivityLabel, StepProgress, StepHeading, StepProgressSection ×2 | Progress, Spinner, StepProgress | UL-15 | done: Progress, Spinner, StepProgress `78f2750d`; StepHeading gone `b9b558fa`; FormProgress gone, FormRow `progress` trailing `93f0b2f7` |
| DC-19 | Avatar and tile sizes | 11 AVATAR constants, 4 avatar forks, 5 hero-icon size mechanisms | Avatar, IconTile, HeroIcon | UL-15 | done: avatar, tile and hero roles `78f2750d`; no styling constants in features (suppressions empty `f04fa170`, old kit gone `93f0b2f7`) |
| DC-20 | Page title | 5 Android mechanisms, 4 title registries, 6 inline duplicates | ScreenHeader, routes | UL-16 (one title mechanism); route table UL-40 | doing: one title recipe in the templates `58967b94`; route registries UL-40 |
| DC-21 | Page template | FirstRunPage, StepFrame, FormScreen ×2, LargeTitle, hand ScrollViews | FlowPage, ListScreen, FormScreen, SheetScreen | UL-16 | done: templates `58967b94`; Chats, first run, new Space on them; StepFrame gone `b9b558fa` |
| DC-22 | Surface, shadow, corners | 4 shadow mechanisms, 5 corner helpers, page/grouped looks | Surface, theme | UL-02, UL-10 | done: one Surface, relative ladder `d3fc55e3`; Bubble and ReplySheet shadows gone `116a0b12`; kit value rule `f6a46eeb` |
| DC-23 | Native text styles | 29 hand-typed SwiftUI/Compose styles | NativeText, nativeFont | UL-10 | done: kit hosts on nativeFont `d3fc55e3`; features draw no native text (suppressions empty `f04fa170`, old kit gone `93f0b2f7`) |
| DC-24 | Icon sizes | 13 values from 5 sources | Icon size roles | UL-02, UL-10 | done in the kit `d3fc55e3`; old GLYPH constants go with their components |
| DC-25 | Memory row | MemoryResultRow, MemoriesSheetView rows, SourcesContent heading, MemoryRowView | one memory row on ListItem | UL-22 | done `2f06fd38` |
| DC-26 | Profile header | HeaderBlock, HeaderActions, HeaderBar, ProfileGroup | ProfileHeader, ActionTiles | UL-17 | done `299f4004` |
| DC-27 | Benefit and feature lists | Benefit, AllSetPage list, NotificationsPage list, PlanHero Feature, planBullets | IconList | UL-17 | done: IconList in first run `d3a530ec`, plan features an array `b9b558fa` |
| DC-28 | Illustration | SpaceIllustration, auth ArtParts, GiftArt | illustration parts | UL-17 | done: Art in the kit `2c0827f9`; SpaceIllustration on Art `b9b558fa` |
| DC-29 | Sign-in surfaces | WelcomePage, SignInSheet (buttons stack, failure text) | a SignInProviders pattern | UL-24 | done `d3a530ec`, `299f4004` |
| DC-30 | Disabled state | 4 looks (opacity, disabled tokens, native disabled, none; the disabled text button draws a filled chip, UL-04) | Touchable state layers | UL-10 | done `d3fc55e3` |
| DC-31 | "Copied" feedback | CopyCodeButton, invite link copy | `copyText`, CodeDisplay | UL-05, UL-17 | done `d3a530ec` (CopyCodeButton gone) |
| DC-32 | Open system settings for a permission | 2 paths | `lib/platform` | UL-05 | done `35f122be` |
| DC-33 | Avatar ring colour | picked per screen (`card`, `cardGrouped`, derived) | SurfaceContext | UL-15 | done `d3fc55e3` (rings read the surface behind them) |
| DC-34 | Search filter rule | 2 rules (chooser, forward) | `matchesQuery` | UL-05 | done `35f122be` |
| DC-35 | App-specific visual components in features | Bubble, Timeline shell, ConversationHeader, Composer, inline suggestions, MediaViewer, ChatRow, MemoryRow | `src/ui/domain/*` under kit rules | UL-20, UL-21, UL-22 | done: chats `c5f1e36a`, memories `2f06fd38`, conversation `116a0b12`, gallery `299f4004` |
| DC-36 | Inline links | LegalLinks, MessageText | LinkText | UL-11 | done: LinkText on Welcome `d3a530ec`, MessageText `116a0b12`, LegalLinks `b9b558fa` |
| DC-37 | Searchable picker | the country sheet (a seventh search look) | SearchablePickerSheet | UL-17 | done `d3a530ec` |
| DC-38 | Explaining a status mark | none (R3-39 asked) | InfoPopover | UL-14 | done `cfa72747` |
| DL-01 | Paged read | 9 hooks, 5 drains, 4 resets | usePagedRead | UL-05 | done `35f122be` (useEveryChat and search drain: UL-40) |
| DL-02 | Query keys and defaults | 6 factories, 9 raw arrays, per-hook staleTime | qk, makeQueryClient | UL-40 | open |
| DL-03 | Mutations and reporting | hand-written settle, 36 report closures | useAccountMutation, reportError | UL-40 | open |
| DL-04 | Session errors | 3 classes, 6 mappers | callRoute, SessionError | UL-40 | open |
| DL-05 | Ready account | 18 copies | readyAccountOf | UL-40 | open |
| DL-06 | Network fan-out and merge | 2 merges, 3 label tables | mergeStreams, network | UL-05, UL-15, UL-40 | doing: `ui/networks` gone `78f2750d`; merge UL-40 |
| DL-07 | Names for ids | 5 hooks | useNames | UL-40 | open |
| DL-08 | Native scope objects | 32 spellings | connectionScope, chatScope | UL-40 | open |
| DL-09 | Observable stores | 16 | createStore | UL-40 | open |
| DL-10 | Select All models | 2 | pickset | UL-40 | open |
| DL-11 | Step flows | 2 | defineFlow | UL-40 | open |
| DL-12 | Routes, titles, params | 4 tables, 19 parsers, 84 literal paths | routes | UL-40 | open |
| DL-13 | Dates | 7 formatters | format/date | UL-05 | done `35f122be` |
| DL-14 | Counts, plurals, bytes | 21 plurals, 2 sizeText, 2 badge caps | format | UL-05, UL-15 | done `35f122be`, `78f2750d` |
| DL-15 | Chat titles and names | 2 chatTitle, 11 inline fallbacks | names | UL-05 | done `35f122be` |
| DL-16 | Platform helpers | haptics in a feature, 3 share paths, 2 clipboard, 2 reduced-motion hooks | lib/platform, ui/hooks | UL-05, UL-10, UL-14 | doing: one reduced-motion hook `d3fc55e3`; `native-actions` share in UL-14 |
| DL-17 | Foreground and timers | 6 AppState listeners, 3 raw timers | foreground, timers | UL-40 | open |
| DL-18 | Shared copy | 18 "Try again", repeated error sentences | copy | UL-05 | done `35f122be` |

## Rule breaks found by the audit

| ID | Where | Rule | Card | Status |
| --- | --- | --- | --- | --- |
| RB-1 | `src/db/local.ts:34,43` swallows rejections | AP-04 | UL-40 | open |
| RB-2 | `src/features/account/components/settings/useSystemNotifications.ts:31` maps an unknown error to null | AP-04 | UL-40 | open |
| RB-3 | `src/features/connections/clock.ts:12` `setInterval` ticker; 3 raw `setTimeout` outside `Timers` | AP-13 | UL-40 | open |
| RB-4 | `src/connectors/runtime.ts:30` bare `catch` (frozen legacy file) | AP-04 | its M-task | open |

## Round-3 comments

Owner: the token, rule or component that fixes it at the root. Card: where the screen is finished and recaptured.

| ID | Point | Owner | Cards | Status |
| --- | --- | --- | --- | --- |
| R3-01 | Back is a chevron only on large-title pages; correct icon sizes | R-8, ScreenHeader, Icon roles | UL-16, UL-24 | doing: chevron-only back `d3a530ec`; a page-own back sits 18 px in on Android (useBarActions) |
| R3-02 | Android Link button visible, with a background | Button | UL-11, UL-24 | done on Android `d3a530ec` |
| R3-03 | iOS buttons are Liquid Glass | R-3, Button | UL-11 | doing: glass in code; iOS check waits for UL-07b |
| R3-04 | "+ Link" icon | Button `icon` on both platforms | UL-11, UL-24 | done on Android `d3a530ec` |
| R3-05 | Pairing code aligned, symmetric padding | CodeDisplay | UL-17, UL-24 | done on Android `d3a530ec` |
| R3-06 | Callout and demo for Live Activity / PiP | Callout `media` | UL-15, UL-24 | doing: Callout with an empty media slot `d3a530ec`; demo from DR-11 |
| R3-07 | iOS PiP | Live Activity captured, PiP prototyped, both shown (owner, RFC §11) | DR-11 | open |
| R3-08 | Primary button highlighted again | R-4, ActionArea | UL-11, UL-24 | done on Android `d3a530ec` |
| R3-09 | Gift title "Welcome" | copy | UL-25 | done in code `b9b558fa`; frames at UL-31 |
| R3-10 | Gift body copy | copy | UL-25 | done in code `b9b558fa`; frames at UL-31 |
| R3-11 | Gift title the standard size | FlowPage, `screenTitle` | UL-16, UL-25 | done in code `b9b558fa`; frames at UL-31 |
| R3-12 | Chats on iOS against WhatsApp | ScreenHeader, Row chat density | UL-16, UL-20 | doing: built `c5f1e36a`; iOS frames wait for UL-07b |
| R3-13 | Chats on Android against WhatsApp | ScreenHeader details; the rounded container stays (owner, RFC §11) | UL-16, UL-20 | done on Android `c5f1e36a`; iOS frames wait for UL-07b |
| R3-14 | More space between title and pills | `headerTitleToControl` | UL-07 (header measured), UL-16, UL-20 | done on Android `c5f1e36a`; iOS frames wait for UL-07b |
| R3-15 | Spaces as scrolling pills with add | R-7, ChipBar | UL-11, UL-20 | done in code: pills on Chats `c5f1e36a`, Android full pills with no outline `731033fa`; frames at UL-31 |
| R3-16 | Android search bar too tall | R-6, SearchField 48 dp | UL-07 (48 dp spike), UL-13 | done on Android `c5f1e36a`; iOS frames wait for UL-07b |
| R3-17 | Remove the duplicate search icon | ScreenHeader | UL-20 | done on Android `c5f1e36a`; iOS frames wait for UL-07b |
| R3-18 | iOS search at the top | R-6, ScreenHeader | UL-16, UL-20 | doing: built `c5f1e36a`; iOS frames wait for UL-07b |
| R3-19 | Forward search is a field, not an icon | SelectableList | UL-17, UL-21 | done in code `116a0b12`: Forward's search is the kit field; frames at UL-31 |
| R3-20 | Forward like WhatsApp's or Choose Chats | SelectableList, one pick (owner: C130 stands) | UL-17, UL-21 | done in code `116a0b12`: Forward is SelectableList with one pick; frames at UL-31 |
| R3-21 | Android raised surfaces lighter | R-1, surface ladder | UL-02 | open |
| R3-22 | Pure greyscale greys | R-2, palette | UL-02 | open |
| R3-23 | At the bottom, messages sit above the collapsed strip | conversation list inset | UL-21 | done in code `116a0b12`: the timeline follows its end as the strip arrives (test fails on the old code); frames at UL-31 |
| R3-24 | Memory sheet text and spacing | Sheet, type styles | UL-14, UL-22 | done in code `2f06fd38`; Android frame pending (emulator overloaded) |
| R3-25 | Long-press menu without shadow | R-9, ContextMenu (iOS on `modules/context-preview`: the spike removed the shadow) | UL-07b (spike), UL-14, UL-21 | done: ContextMenu on context-preview `cfa72747`; the preview has no shadow on the iOS 27 Simulator `731033fa` |
| R3-26 | Reply sheet: no shadow, backdrop shading | R-9, Sheet scrim | UL-14, UL-21 | done in code `116a0b12`: reply sheet on the modal surface, no shadow, the rest dimmed; `scrim: none` removed; frames at UL-31 |
| R3-27 | Fill icon means "into the input", quiet colour | IconButton `secondary`; icon `arrow.down.to.line` / `vertical_align_bottom` | UL-11, UL-21 | done in code `116a0b12`: quiet IconButton with the Insert icon fills the composer (ui.md §3.2); frames at UL-31 |
| R3-28 | One search bar look | R-6, SearchField | UL-13 | done in code: Forward `116a0b12`, Choose Chats `b9b558fa`; frames at UL-31 |
| R3-29 | Search at the top above the pills | ScreenHeader | UL-16, UL-22 | done on Android `2f06fd38` |
| R3-30 | Messages heading in search | search sections | UL-22 | done on Android `2f06fd38` |
| R3-31 | Sort button standard size and icon | IconButton, Menu trigger | UL-14, UL-22 | done on Android `2f06fd38` |
| R3-32 | Native M3 menu, no clipped shadow | Menu on the Expressive module | UL-14 | done on Android `2f06fd38` |
| R3-33 | Sources: no big gap | SheetScreen layout | UL-16, UL-22 | done on Android `2f06fd38` |
| R3-34 | Sources title on Android | Sheet `title` on both platforms | UL-14, UL-22 | done on Android `2f06fd38` |
| R3-35 | Sources elevation lightest on light | R-1 | UL-02, UL-22 | done on Android `2f06fd38` |
| R3-36 | iOS action buttons under the profile | R-13, ProfileHeader | UL-17, UL-23 | done on Android `299f4004` (frames to retake; iOS waits for UL-07b) |
| R3-37 | Normal font size for those buttons | ActionTiles label style | UL-17 | done on Android `299f4004` (frames to retake; iOS waits for UL-07b) |
| R3-38 | Icon sizes in those buttons | Icon roles | UL-10, UL-17 | done on Android `299f4004` (frames to retake; iOS waits for UL-07b) |
| R3-39 | The green dot: explain or remove | not a sync status: the WhatsApp network badge drawn inline beside the subtitle; removed there, the avatar keeps its corner badge | UL-23 | done on Android `299f4004` (frames to retake; iOS waits for UL-07b) |
| R3-40 | New Space intro icons too small on iOS | HeroIcon size roles | UL-15, UL-25 | done in code `b9b558fa`; frames at UL-31 |
| R3-41 | Callout on Choose Chats | Callout | UL-25 | done in code `b9b558fa`; frames at UL-31 |
| R3-42 | Picked strip does not scroll away | SelectableList | UL-17, UL-25 | done in code `b9b558fa`; frames at UL-31 |
| R3-43 | Help text under the avatars, space above search | SelectableList | UL-17, UL-25 | done in code `b9b558fa`; frames at UL-31 |
| R3-44 | One search bar | SearchField | UL-13 | done in code: Choose Chats on the kit field `b9b558fa`; frames at UL-31 |
| R3-45 | Padding around step progress | StepProgress in FlowPage | UL-16, UL-25 | done in code `b9b558fa`; frames at UL-31 |
| R3-46 | Symmetric vertical spacing | FlowPage layout roles | UL-16, UL-25 | done in code `b9b558fa`; frames at UL-31 |
| R3-47 | No "Add icon" text; (+) badge on the camera | Avatar `addBadge` | UL-15, UL-25 | done in code `b9b558fa`; frames at UL-31 |
| R3-48 | Callout on Details | Callout | UL-25 | done in code `b9b558fa`; frames at UL-31 |
| R3-49 | Plan icon smaller | HeroIcon size role | UL-15, UL-25 | done in code `b9b558fa`; frames at UL-31 |
| R3-50 | iOS plan features in a box | ChoiceCard, R-12 | UL-17, UL-25 | done in code `b9b558fa`; frames at UL-31 |
| R3-51 | "Your space" row at the end of the page | screen order | UL-25 | done in code `b9b558fa`; frames at UL-31 |
| R3-52 | Invite page on Android: spacing, share icon, radii | FormScreen roles, IconTile (not caused by iOS: four Android-only sources of radii and gaps) | UL-25 | done in code `b9b558fa`; frames at UL-31 |
| R3-53 | Email field joined to its list | AddressField | UL-13, UL-25 | done in code `b9b558fa`; frames at UL-31 |
| R3-54 | Radio for single choice | R-5, SelectionMark | UL-12 | done in code `b9b558fa`; frames at UL-31 |
| R3-55 | Every plan a card with an icon | ChoiceCard | UL-17, UL-25 | done in code `b9b558fa`; frames at UL-31 |
| R3-56 | Plan spacing and hierarchy (iOS style) | ChoiceCard | UL-17, UL-25 | done in code `b9b558fa`; frames at UL-31 |
| R3-57 | iOS round check | R-5, SelectionMark | UL-12, UL-25 | done in code `b9b558fa`; frames at UL-31 |
| R3-58 | Clear as a destructive chip | Chip `tone="destructive"` | UL-11, UL-23 | done in code `299f4004`; frame to retake |
| R3-59 | Delete dialog: only the signed-in provider | account sign-in providers | UL-26, UL-23 | done `1a179436`, `299f4004`; frame to retake |
