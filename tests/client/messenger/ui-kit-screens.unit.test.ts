import { folderContract, noop } from "./ui-kit.support";

// RFC §7.9: ScreenHeader, ListScreen, FormScreen, SheetScreen, FlowPage, SelectionBar; with UL-24 the flow's
// stack, the welcome's brand page and the web page a sign-in opens.
const RFC = [
  "BrandPage",
  "FlowPage",
  "FlowStack",
  "FormScreen",
  "ListScreen",
  "ScreenHeader",
  "SelectionBar",
  "SheetScreen",
  "WebPage",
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
});
