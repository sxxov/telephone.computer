import { folderContract, noop } from "./ui-kit.support";
import { animated } from "./ui-animated.support";

// RFC §7.9: ScreenHeader, ListScreen, FormScreen, SheetScreen, FlowPage, SelectionBar; with UL-24 the flow's
// stack, the welcome's brand page and the web page a sign-in opens; with UL-30 the root every route runs in, the
// stack of routes with the bar options of each look, and the splash hold the root layout takes; with UL-36 the
// pill bar of the header's search while it is active, over the results (AD0-39: scopes are pills, never a
// segmented control).
const RFC = [
  "AppRoot",
  "BrandPage",
  "FlowPage",
  "FlowStack",
  "FormScreen",
  "ListScreen",
  "PushedScreen",
  "ScreenHeader",
  "SearchScopes",
  "SelectionBar",
  "SheetScreen",
  "ShellStack",
  "UnderBar",
  "WebPage",
  "holdSplashForIcons",
  "useBar",
  "useFlowScreens",
  "Arriving",
  "Cover",
  "useCoverReveal",
];

const header = {
  title: "Chats",
  search: { value: "", onChange: noop, placeholder: "Search" },
  filters: {
    items: [{ key: "all", label: "All" }],
    selected: "all",
    onChange: noop,
    accessibilityLabel: "Spaces",
  },
};

folderContract("screens", RFC, {
  // The providers and hosts every route runs in; the routes are its children.
  AppRoot: { props: { children: "Routes" }, shows: "Routes" },
  // The navigator: its routes are the stack's children, and a bar option set is a hook's data, not a drawing.
  ShellStack: { props: { children: "Routes" }, shows: "Routes" },
  useBar: { props: {}, hook: true, quiet: true },
  // A region replacing its placeholder (OWN-6): the hook is state, the two components are the content's and the
  // placeholder's fades; each is the box it is given.
  useCoverReveal: { props: { pending: false }, hook: true, quiet: true },
  Arriving: {
    props: { progress: new animated.Value(1), children: "Content" },
    shows: "Content",
  },
  Cover: {
    props: { progress: new animated.Value(0), children: "Placeholder" },
    shows: "Placeholder",
  },
  // A flow's steps as screens of the app's one stack: elements for the stack to list, not a drawing.
  useFlowScreens: {
    props: { prefix: "onboarding", routes: [{ name: "index", title: "A" }] },
    hook: true,
    quiet: true,
  },
  // A pushed route draws its skeleton first and its content once the push has ended.
  PushedScreen: {
    props: { skeleton: "Skeleton", children: "Content" },
    quiet: true,
    shows: "Skeleton",
  },
  // It takes the hold and returns: nothing is drawn.
  holdSplashForIcons: { props: {}, quiet: true },
  BrandPage: {
    props: { children: "Sign-in buttons" },
    shows: "Sign-in buttons",
  },
  FlowStack: {
    props: { routes: [{ name: "index", title: "All Your Chats" }] },
    quiet: true,
  },
  WebPage: {
    props: {
      title: "www.instagram.com",
      source: { url: "https://www.instagram.com/" },
      reloads: 0,
      close: { label: "Cancel sign-in", onPress: noop },
      done: { label: "Done", onPress: noop },
      notice: { text: "Finish signing in on the page." },
      admit: () => true,
      onNavigated: noop,
      onLoadError: noop,
    },
    symbols: ["close"],
    shows: "Finish signing in on the page.",
  },
  FlowPage: {
    props: {
      title: "Link your chats",
      subtitle: "Pick the apps to link.",
      step: { step: 1, count: 3 },
      action: { primary: { label: "Continue", onPress: noop } },
    },
    // iOS's bar draws the title; the page's own words show on both platforms.
    shows: "Pick the apps to link.",
  },
  FormScreen: {
    props: { header: { title: "Settings" }, children: "Sections" },
    shows: "Sections",
  },
  ListScreen: {
    props: {
      header,
      items: [{ id: "a", name: "Family" }],
      keyOf: (item: r<{ id: string }>) => item.id,
      renderItem: (item: r<{ name: string }>) => item.name,
      status: { state: "loading", label: "Reading chats" },
    },
    shows: "Family",
  },
  // The pills are content on both platforms; iOS's bar draws the title and the search.
  ScreenHeader: { props: header, shows: "All" },
  // The scopes are the pill bar's pills, the chosen one in the accent; Sort sits at their end.
  SearchScopes: {
    props: {
      scopes: {
        items: [
          { key: "all", label: "All" },
          { key: "messages", label: "Messages" },
        ],
        selected: "all",
        onChange: noop,
        accessibilityLabel: "Search scope",
      },
      trailing: "Sort",
    },
    shows: "Messages",
  },
  SelectionBar: {
    props: {
      title: "2 selected",
      actions: [
        {
          key: "forward",
          label: "Forward",
          icon: "forwardMessage",
          onPress: noop,
        },
      ],
      onClose: noop,
    },
    // The bar's items are data for the navigator: on iOS the toolbar's, on Android the top app bar's.
    symbols: ["close", "forwardMessage"],
    shows: "Forward",
  },
  SheetScreen: {
    props: { title: "Sources", children: "Rows" },
    shows: "Rows",
  },
  // Pinned content under a transparent bar: it draws its children, below the bar's room.
  UnderBar: { props: { children: "Media" }, shows: "Media" },
});
