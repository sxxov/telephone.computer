import { useEffect, useRef } from "react";
import { TextInput, View } from "react-native";
import { caretProps } from "../components/caret";
import { IconButton } from "../controls/IconButton";
import { useLayout } from "../primitives/layout";
import { Icon } from "../primitives/Icon";
import { useTheme } from "../theme/useTheme";
import { searchColors } from "./colors";
import { FIELD_WORDS } from "./copy";
import { attachSearch } from "./searchHandle";
import type { SearchState } from "./searchState";
import type { SearchFieldProps } from "./types";

/**
 * iOS, in a sheet or above a picker's list: the system search field's look,
 * drawn where it is placed, so it matches the bar's own under a large title
 * (§0 R-6): a 44 pt capsule on the inset fill of its surface, the magnifier,
 * the placeholder in the secondary role and the system clear button while
 * editing. Focusing it starts search and puts the glass Cancel button beside
 * it, which ends search and closes the keyboard.
 */
export function SearchFieldIos(
  props: r<SearchFieldProps & { state: SearchState }>,
) {
  const theme = useTheme();
  const { state } = props;
  const input = useRef<TextInput>(null);
  const placement = useLayout(props.layout);
  const colors = searchColors(theme, props.placement);
  const { maxFontSizeMultiplier, ...body } = theme.textStyle.body.rn;
  const leave = () => {
    input.current?.blur();
    state.end();
  };
  const { handle } = props;
  useEffect(() => {
    attachSearch(handle, {
      focus: () => input.current?.focus(),
      blur: () => input.current?.blur(),
    });
    return () => attachSearch(handle, null);
  }, [handle]);
  return (
    <View
      style={[
        { flexDirection: "row", alignItems: "center", gap: theme.spacing[2] },
        placement,
      ]}
    >
      <View
        style={{
          flex: 1,
          minHeight: theme.size.control.search,
          flexDirection: "row",
          alignItems: "center",
          gap: theme.spacing[1.5],
          paddingHorizontal: theme.spacing[3],
          borderRadius: theme.radius.control,
          backgroundColor: colors.container,
        }}
      >
        <Icon name="search" size="inline" />
        <TextInput
          ref={input}
          accessibilityLabel={props.placeholder}
          placeholder={props.placeholder}
          placeholderTextColor={colors.placeholder}
          {...caretProps(theme)}
          value={props.value}
          onChangeText={state.change}
          onFocus={state.begin}
          onSubmitEditing={state.submit}
          returnKeyType="search"
          autoCapitalize="none"
          autoCorrect={false}
          clearButtonMode="while-editing"
          maxFontSizeMultiplier={maxFontSizeMultiplier}
          style={{ flex: 1, color: colors.text, ...body }}
        />
      </View>
      {state.active ? (
        <IconButton
          icon="close"
          accessibilityLabel={FIELD_WORDS.cancel}
          onPress={leave}
        />
      ) : null}
    </View>
  );
}
