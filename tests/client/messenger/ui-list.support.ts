import { mock } from "bun:test";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

const anchor = fileURLToPath(
  new URL(
    "../../../packages/client/messenger/src/ui/screens/ListScreen.tsx",
    import.meta.url,
  ),
);
const resolved = (specifier: string) =>
  realpathSync(Bun.resolveSync(specifier, anchor));

// The kit's virtualised list (ListScreen and the pickers, SelectableList and
// SearchablePickerSheet, which the kit's front door exports), the one stand-in
// the kit's tests share:
// a host element named "FlashList", so a test reads the props it was given,
// holding what the list would draw: its header, each item's row (or its empty
// state) and its footer. Feature tests that read only the props mock it again
// as a bare host (chats.support, conversation.support).
type ListProps = r<{
  data?: readonly unknown[] | null;
  renderItem?: (info: r<{ item: unknown; index: number }>) => unknown;
  ListHeaderComponent?: unknown;
  ListEmptyComponent?: unknown;
  ListFooterComponent?: unknown;
}>;
await mock.module(resolved("@shopify/flash-list"), () => ({
  FlashList: (props: ListProps) => {
    const data = props.data ?? [];
    const rows =
      data.length === 0
        ? [props.ListEmptyComponent ?? null]
        : data.map((item: unknown, index: number) =>
            props.renderItem?.({ item, index }),
          );
    return {
      type: "FlashList",
      props: {
        ...props,
        children: [
          props.ListHeaderComponent ?? null,
          ...rows,
          props.ListFooterComponent ?? null,
        ],
      },
    };
  },
}));

// The native stack's header height, which a pinned column reads to start under
// a transparent bar: none outside a navigator, as in a test.
const { createContext } = (await import(resolved("react"))) as {
  createContext: (value: unknown) => unknown;
};
await mock.module(resolved("expo-router/react-navigation"), () => ({
  HeaderHeightContext: createContext(undefined),
}));
