import { folderContract, noop } from "./ui-kit.support";

// RFC §7.9: ScreenHeader, ListScreen, FormScreen, SheetScreen, FlowPage, SelectionBar.
const RFC = [
  "FlowPage",
  "FormScreen",
  "ListScreen",
  "ScreenHeader",
  "SelectionBar",
  "SheetScreen",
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
  FlowPage: {
    props: {
      title: "Link your chats",
      subtitle: "Pick the apps to link.",
      step: { step: 1, count: 3 },
      action: { primary: { label: "Continue", onPress: noop } },
    },
    shows: "Link your chats",
  },
  FormScreen: {
    props: { header: { title: "Settings" }, children: "Sections" },
    shows: "Settings",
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
  ScreenHeader: { props: header, shows: "Chats" },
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
    shows: "2 selected",
  },
  SheetScreen: {
    props: { title: "Sources", children: "Rows" },
    shows: "Sources",
  },
});
