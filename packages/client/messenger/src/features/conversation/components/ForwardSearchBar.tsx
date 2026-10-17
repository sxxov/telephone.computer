import { Stack } from "expo-router";

/**
 * The native search bar of Forward To: the navigation bar's own on iOS, the
 * top app bar's search on Android. Typing reports the text, which narrows the
 * chats.
 */
export function ForwardSearchBar(
  props: r<{ onChange: (text: string) => void }>,
) {
  return (
    <Stack.SearchBar
      placeholder="Search chats"
      autoCapitalize="none"
      hideWhenScrolling={false}
      onChangeText={(event: r<{ nativeEvent: { text: string } }>) =>
        props.onChange(event.nativeEvent.text)
      }
    />
  );
}
