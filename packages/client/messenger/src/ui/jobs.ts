/**
 * Every UI job and the one kit component that owns it (ui-library.md §3,
 * §5.1), by kit folder. Before building anything, find the job here: if it
 * has an owner, use or extend that owner; never build a local copy. The
 * catalogue's index lists the kit by these jobs.
 */
type KitFolder =
  | "primitives"
  | "controls"
  | "lists"
  | "fields"
  | "overlays"
  | "identity"
  | "feedback"
  | "screens"
  | "patterns"
  | "domain/chats"
  | "domain/conversation"
  | "domain/memories"
  | "domain/gallery";

/** A job, in a few words, and the export that owns it. */
type KitJob = { job: string; owner: string };

export const JOBS: Readonly<Record<KitFolder, readonly KitJob[]>> = {
  primitives: [
    { job: "Text in a type style and tone", owner: "Text" },
    { job: "Text inside a native host (kit only)", owner: "NativeText" },
    { job: "A symbol at a size role", owner: "Icon" },
    {
      job: "A surface of the ladder: page, card, quiet fill",
      owner: "Surface",
    },
    { job: "A container with role padding", owner: "Box" },
    { job: "Children in a line with a role gap", owner: "Stack" },
    {
      job: "Anything pressable: pressed, disabled and busy states",
      owner: "Touchable",
    },
  ],
  controls: [
    { job: "A button of any emphasis, tone and size", owner: "Button" },
    { job: "A button that is a glyph", owner: "IconButton" },
    { job: "A link inside prose", owner: "LinkText" },
    {
      job: "The bar's buttons, close, overflow menu and a title view",
      owner: "useBarActions",
    },
    {
      job: "A screen's bottom primary and secondary action",
      owner: "ActionArea",
    },
    {
      job: "A pill: a filter, a removable entry, a small action",
      owner: "Chip",
    },
    { job: "Filters as scrolling pills, add last", owner: "ChipBar" },
    {
      job: "A chip bar's room before its pills are known (never placeholder pills)",
      owner: "ChipBarSkeleton",
    },
    { job: "An on/off control", owner: "Switch" },
    {
      job: "Two or three exclusive choices that are not filters",
      owner: "SegmentedControl",
    },
  ],
  lists: [
    { job: "A row of a long, virtualised list", owner: "Row" },
    {
      job: "A row's placeholder while its data arrives, at the row's size",
      owner: "RowSkeleton",
    },
    {
      job: "A memory row's placeholder while its group is read",
      owner: "MemoryRowSkeleton",
    },
    { job: "A row of a short native group or settings", owner: "FormRow" },
    { job: "A native group of rows", owner: "FormSection" },
    {
      job: "A plain block among a form's groups: cards, a callout",
      owner: "FormBlock",
    },
    { job: "A group of virtualised rows under a title", owner: "ListSection" },
    {
      job: "A long list of groups in a page or a sheet, item by item",
      owner: "GroupedList",
    },
    {
      job: "A group's header in a list drawn item by item",
      owner: "ListHeader",
    },
    {
      job: "The note under a group in a list drawn item by item",
      owner: "ListFooter",
    },
    {
      job: "A choice's mark: radio, round check, checkbox",
      owner: "SelectionMark",
    },
    { job: "A native group read a page at a time", owner: "PagedSection" },
    {
      job: "A list's state at its end: reading, failed, empty",
      owner: "ListStatus",
    },
    { job: "A page's or list's \"nothing here\"", owner: "EmptyState" },
    { job: "The A–Z strip beside a long list", owner: "LetterIndex" },
  ],
  fields: [
    { job: "A text field", owner: "TextField" },
    { job: "The growing message input", owner: "MessageInput" },
    {
      job: "The clear control at the end of a field that holds text",
      owner: "FieldClear",
    },
    { job: "Search", owner: "SearchField" },
    {
      job: "Starting search, or taking its keyboard, from outside the field",
      owner: "useSearchHandle",
    },
    { job: "A phone number with its country", owner: "PhoneNumberField" },
    { job: "Adding addresses to a list under a field", owner: "AddressField" },
  ],
  overlays: [
    { job: "A menu in content", owner: "Menu" },
    { job: "A message's long-press menu", owner: "ContextMenu" },
    { job: "An explanation behind an (i)", owner: "InfoPopover" },
    { job: "A sheet over the screen", owner: "Sheet" },
    {
      job: "Confirm, choose, tell and prompt (the dialogs service), and a searchable pick asked from a form (pickers)",
      owner: "DialogHost",
    },
    {
      job: "A short message about what just happened (the snackbar service)",
      owner: "SnackbarHost",
    },
    {
      job: "A notice about something that holds, that stands until it is over (the composer's wait for the network)",
      owner: "InlineSnackbar",
    },
  ],
  identity: [
    { job: "A person's or chat's photo or monogram", owner: "Avatar" },
    { job: "A glyph on a tile", owner: "IconTile" },
    { job: "The big glyph that heads a page", owner: "HeroIcon" },
    { job: "A count of new things", owner: "Badge" },
    { job: "A network's logo at an avatar's corner", owner: "NetworkBadge" },
    { job: "A linked app's own logo", owner: "BrandLogo" },
    { job: "A Space's glyph or initial", owner: "SpaceIcon" },
    { job: "Choosing a Space's glyph and colour", owner: "SpaceIconPicker" },
  ],
  feedback: [
    { job: "An explanation, notice or banner", owner: "Callout" },
    { job: "A linear progress bar", owner: "Progress" },
    { job: "Waiting that cannot be measured", owner: "Spinner" },
    {
      job: "A region whose shape is unknown, or an action in flight: never flashes",
      owner: "Loader",
    },
    {
      job: "The placeholders of content that is still arriving, in its final size",
      owner: "Skeleton",
    },
    {
      job: "One shimmer sweeping every skeleton of a region at once",
      owner: "Shimmer",
    },
    {
      job: "Content replacing its skeleton: a cross-fade in place",
      owner: "Reveal",
    },
    { job: "Where a person is in a flow", owner: "StepProgress" },
    { job: "The dots under a set of pages", owner: "PageDots" },
  ],
  screens: [
    {
      job: "A laid-out region replacing its placeholder: when it is read, and the fade of both",
      owner: "useCoverReveal",
    },
    {
      job: "A region's content fading in as its placeholder fades out over it",
      owner: "Arriving",
    },
    {
      job: "The placeholder drawn over a region, from its top edge, fading out as the content arrives",
      owner: "Cover",
    },
    {
      job: "The header stack: bar, large title, search, pills",
      owner: "ScreenHeader",
    },
    {
      job: "Search's scopes over its results, as pills, Sort at the end",
      owner: "SearchScopes",
    },
    { job: "A page that is one long list", owner: "ListScreen" },
    { job: "A settings or details page of native groups", owner: "FormScreen" },
    { job: "A first-run or new-Space step", owner: "FlowPage" },
    { job: "A flow's own stack of steps and their titles", owner: "FlowStack" },
    {
      job: "A flow's steps as screens of the app's one stack (the first run)",
      owner: "useFlowScreens",
    },
    {
      job: "The welcome: the brand lockup over the sign-in",
      owner: "BrandPage",
    },
    { job: "Someone else's page inside the app: a sign-in", owner: "WebPage" },
    { job: "A route shown as a sheet", owner: "SheetScreen" },
    {
      job: "Pinned content at the top of a page, below a transparent bar",
      owner: "UnderBar",
    },
    {
      job: "A pushed route's first frame: its skeleton, before its content mounts",
      owner: "PushedScreen",
    },
    { job: "The bar of selection mode", owner: "SelectionBar" },
    {
      job: "What every route runs in: safe areas, keyboard, the service hosts",
      owner: "AppRoot",
    },
    {
      job: "The app's one stack of routes, with the shared bar options",
      owner: "ShellStack",
    },
    {
      job: "A route's bar options by look: standard, large title, form, sheet",
      owner: "useBar",
    },
    {
      job: "The splash, held until the icon font is loaded",
      owner: "holdSplashForIcons",
    },
  ],
  patterns: [
    { job: "A profile's photo, name and subtitle", owner: "ProfileHeader" },
    {
      job: "A profile's placeholder while it is read",
      owner: "ProfileHeaderSkeleton",
    },
    { job: "A profile's actions under its photo", owner: "ActionTiles" },
    { job: "Picking chats or people", owner: "SelectableList" },
    { job: "The picked items, pinned and removable", owner: "SelectedStrip" },
    { job: "A selectable card: a plan", owner: "ChoiceCard" },
    { job: "A code to copy, with its countdown", owner: "CodeDisplay" },
    { job: "Benefits or features with glyphs", owner: "IconList" },
    { job: "A short list of points", owner: "BulletList" },
    {
      job: "A searchable single choice in a sheet: a country",
      owner: "SearchablePickerSheet",
    },
    { job: "The pieces an illustration is drawn from", owner: "Art" },
    {
      job: "The sign-in buttons: the welcome and the sign-in sheet",
      owner: "SignInProviders",
    },
  ],
  "domain/chats": [{ job: "A chat in a list", owner: "ChatRow" }],
  "domain/conversation": [
    { job: "A message's bubble", owner: "Bubble" },
    { job: "The conversation's scrolling shell", owner: "Timeline" },
    {
      job: "The chat's avatar and title in the bar",
      owner: "ConversationHeader",
    },
    { job: "Attach, the input and send", owner: "Composer" },
    { job: "Suggested replies under a message", owner: "InlineSuggestions" },
    { job: "A photo full screen, to zoom", owner: "MediaViewer" },
    {
      job: "A photo in a message, with its time and the way to open it",
      owner: "MessagePhoto",
    },
    {
      job: "An attachment named in a message: a file, a video, a voice message",
      owner: "MessageFile",
    },
    {
      job: "The reactions above the selected message (Android)",
      owner: "ReactionsRow",
    },
    {
      job: "The selected message's row in selection mode (Android)",
      owner: "SelectedRow",
    },
    {
      job: "One message's row: its side and the avatar column",
      owner: "MessageRow",
    },
    {
      job: "The conversation's placeholder messages while its first page is read",
      owner: "MessageListSkeleton",
    },
    {
      job: "A list arriving over its placeholders: none for the first 100 ms, then one fade-through; a list in hand is drawn at once",
      owner: "Arrival",
    },
    { job: "Swipe a message right to reply", owner: "SwipeToReply" },
    { job: "A message's memory sparkle", owner: "Sparkle" },
    { job: "The reply sheet, drawn above the composer", owner: "ReplySheet" },
    { job: "The reply sheet's suggestions", owner: "SuggestionList" },
    { job: "The reply sheet's Ask field", owner: "AskField" },
    {
      job: "A real reply, quoted before the suggestions",
      owner: "RepliedQuote",
    },
    { job: "The reply's strip above the composer", owner: "ReplyStrip" },
    {
      job: "A send the chat does not show yet, and how it stands",
      owner: "SendRow",
    },
    {
      job: "What a send carries, named in its bubble",
      owner: "SendAttachment",
    },
    {
      job: "Every emoji, to react to a message with (the reaction palette's +)",
      owner: "EmojiPicker",
    },
    {
      job: "A bubble just sent rises into its place from the composer",
      owner: "RiseIn",
    },
    {
      job: "What floats over the timeline, above the keyboard",
      owner: "FloatingLayer",
    },
    {
      job: "The composer's dock, dimmed while the reply sheet is up",
      owner: "ComposerDock",
    },
    {
      job: "A conversation's page and gesture root",
      owner: "ConversationFrame",
    },
    {
      job: "A bubble's width where a native menu hosts it",
      owner: "useBubbleWidth",
    },
    {
      job: "Whether messages run under the conversation's bar (Android)",
      owner: "useBarUnder",
    },
  ],
  "domain/memories": [{ job: "One memory in any list", owner: "MemoryRow" }],
  "domain/gallery": [
    { job: "One photo or video of a chat, as a square", owner: "MediaTile" },
    { job: "A chat's newest photos in a group's row", owner: "MediaStrip" },
    { job: "A chat's photos and videos as a grid", owner: "MediaGrid" },
  ],
};
