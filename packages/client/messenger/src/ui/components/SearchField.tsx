import {
  DockedSearchBar,
  Icon as ComposeIcon,
  Text as ComposeText,
} from "@expo/ui/jetpack-compose";
import { fillMaxWidth } from "@expo/ui/jetpack-compose/modifiers";
import { TextInput, View } from "react-native";
import { useNativeSymbol } from "../symbols";
import { useTheme } from "../theme/useTheme";
import { caretProps } from "./caret";
import { Icon } from "./Icon";
import type { Layout } from "./layout";
import { androidColor } from "./nativeModifiers";
import { NativeHost } from "./NativeHost";

/** M3's search bar: 56 dp tall, fully rounded; the search glyph is 24 dp. */
const BAR = 56;
const GLYPH = 24;

export type SearchFieldProps = {
  placeholder: string;
  onChange: (query: string) => void;
  layout?: Layout | undefined;
};

/**
 * A search field inline in a page, above the list it filters (C137: the New
 * Space chats picker). Android: Material 3's docked search bar, 56 dp and
 * fully rounded on surfaceContainerHigh, with the search glyph. iOS: the
 * search capsule. A screen whose whole purpose is search uses the platform's
 * search bar in the navigation bar instead (C132).
 */
export function SearchField(props: r<SearchFieldProps>) {
  const theme = useTheme();
  const { maxFontSizeMultiplier, ...bodyType } = theme.type.body;
  const glyph = useNativeSymbol("search", GLYPH, "mutedForeground");
  if (theme.platform === "android")
    return (
      <NativeHost
        layout={props.layout}
        matchContents={{ vertical: true }}
        minHeight={BAR}
      >
        <DockedSearchBar
          // The bar reads its slots once, so it is composed again when the glyph has been drawn (at once, before any typing).
          key={glyph.android === null ? "drawing" : "drawn"}
          onQueryChange={props.onChange}
          modifiers={[fillMaxWidth()]}
        >
          <DockedSearchBar.Placeholder>
            <ComposeText color={androidColor(theme.tokens.mutedForeground)}>
              {props.placeholder}
            </ComposeText>
          </DockedSearchBar.Placeholder>
          <DockedSearchBar.LeadingIcon>
            {glyph.android === null ? null : (
              <ComposeIcon source={glyph.android} size={GLYPH} />
            )}
          </DockedSearchBar.LeadingIcon>
        </DockedSearchBar>
      </NativeHost>
    );
  return (
    <View
      style={[
        {
          minHeight: theme.size.field,
          flexDirection: "row",
          alignItems: "center",
          gap: theme.space.sm,
          paddingHorizontal: theme.space.md,
          borderRadius: theme.size.field / 2,
          backgroundColor: theme.tokens.muted,
        },
        props.layout,
      ]}
    >
      <Icon name="search" size={18} color="mutedForeground" />
      <TextInput
        accessibilityLabel={props.placeholder}
        placeholder={props.placeholder}
        placeholderTextColor={theme.tokens.mutedForeground}
        {...caretProps(theme)}
        onChangeText={props.onChange}
        returnKeyType="search"
        maxFontSizeMultiplier={maxFontSizeMultiplier}
        style={{ flex: 1, color: theme.tokens.foreground, ...bodyType }}
      />
    </View>
  );
}
