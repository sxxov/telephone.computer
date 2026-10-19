import { Stack } from "expo-router";
import { searchBarColors } from "../../../ui/shell/searchBarColors";
import { useTheme } from "../../../ui/theme/useTheme";

/**
 * The native search bar of Forward To: the navigation bar's own on iOS, the
 * top app bar's search on Android. Typing reports the text, which narrows the
 * chats.
 */
export function ForwardSearchBar(
  props: r<{ onChange: (text: string) => void }>,
) {
  const theme = useTheme();
  return (
    <Stack.SearchBar
      placeholder="Search chats"
      {...searchBarColors(theme)}
      autoCapitalize="none"
      hideWhenScrolling={false}
      onChangeText={(event: r<{ nativeEvent: { text: string } }>) =>
        props.onChange(event.nativeEvent.text)
      }
    />
  );
}
