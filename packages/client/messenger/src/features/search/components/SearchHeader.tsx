import { NATIVE_SEARCH_QUERY_MAX_LENGTH } from "@common/contracts/limits";
import { View } from "react-native";
import { GlassIconButton } from "../../../ui/components/GlassIconButton";
import { SearchField } from "../../../ui/components/SearchField";
import { TabRow } from "../../../ui/components/TabRow";
import { useTheme } from "../../../ui/theme/useTheme";
import { SEARCH_TABS, type SearchState, type SearchTab } from "../state";

export type SearchHeaderProps = {
  state: SearchState;
  /** The chat a search is of, named in the field as a token that cannot be removed; null searches every chat. */
  chatName: string | null;
  onChange: (text: string) => void;
  onSubmit: (text: string) => void;
  onClear: () => void;
  onTab: (tab: SearchTab) => void;
  onOpenSort: () => void;
  onClose: () => void;
};

/**
 * The top of the Search sheet: the field with its Close circle, then the
 * scope tabs and the icon-only sort button.
 */
export function SearchHeader(props: r<SearchHeaderProps>) {
  const theme = useTheme();
  const { chatName } = props;
  return (
    <View style={{ paddingHorizontal: theme.space.lg, gap: theme.space.xs }}>
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: theme.space.sm,
        }}
      >
        <SearchField
          label={
            chatName === null
              ? "Search messages and memories"
              : `Search ${chatName}`
          }
          placeholder={
            chatName === null
              ? "Search messages and memories"
              : "Search this chat"
          }
          value={props.state.draft}
          maxLength={NATIVE_SEARCH_QUERY_MAX_LENGTH}
          onChange={props.onChange}
          onSubmit={props.onSubmit}
          onClear={props.onClear}
          autoFocus
          layout={{ flex: 1 }}
          {...(chatName === null ? {} : { token: chatName })}
        />
        <GlassIconButton
          label="Close search"
          icon="close"
          onPress={props.onClose}
        />
      </View>
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: theme.space.sm,
          minHeight: 44,
        }}
      >
        <TabRow
          label="Search scope"
          tabs={SEARCH_TABS}
          selected={props.state.tab}
          onSelect={props.onTab}
        />
        <GlassIconButton
          label="Sort results"
          icon="sort"
          size="small"
          onPress={props.onOpenSort}
        />
      </View>
    </View>
  );
}
