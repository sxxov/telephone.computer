import { useEffect, useRef } from "react";
import { StyleSheet, TextInput, useWindowDimensions, View } from "react-native";
import { caretProps } from "./caret";
import { IconButton } from "../controls/IconButton";
import { useLayout } from "../primitives/layout";
import { GlassPlate } from "../primitives/GlassPlate";
import { Icon } from "../primitives/Icon";
import { useGlyphBox } from "../primitives/iconSize";
import { Text } from "../primitives/Text";
import { useTheme } from "../theme/useTheme";
import { searchColors } from "./colors";
import { FIELD_WORDS } from "./copy";
import { attachSearch } from "./searchHandle";
import type { SearchState } from "./searchState";
import type { SearchFieldProps } from "./types";

/**
 * The magnifier, drawn as the system field's own: its size and weight (the
 * `field` role, 16.3 pt of ink at the system field's stroke, AD4-4), at the start of
 * the 22 pt column the field gives it, so the placeholder starts where the
 * bar's does (AD2-15). `hidden` keeps only the column, for the placeholder
 * drawn over the input.
 */
function Magnifier(props: r<{ hidden?: boolean }>) {
  const column = useGlyphBox("iconButton");
  return (
    <View
      style={{
        width: column,
        alignItems: "flex-start",
        opacity: props.hidden === true ? 0 : 1,
      }}
    >
      <Icon name="search" size="field" />
    </View>
  );
}

/**
 * The placeholder, drawn by the kit over the empty input where the system's
 * would be, so it ends in an ellipsis inside the field at every text size
 * (AD0-82): after a hidden magnifier's room (the glyph's own box), in the secondary role, the
 * system field's placeholder grey (AD2-15).
 */
function Placeholder(props: r<{ words: string }>) {
  const theme = useTheme();
  return (
    <View
      pointerEvents="none"
      style={[
        StyleSheet.absoluteFill,
        { justifyContent: "center", paddingHorizontal: theme.spacing[3] },
      ]}
    >
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: theme.spacing[1.5],
        }}
      >
        <Magnifier hidden />
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text textStyle="body" tone="secondary" lines={1}>
            {props.words}
          </Text>
        </View>
      </View>
    </View>
  );
}

/**
 * iOS, in a sheet or above a picker's list: the system search field's look,
 * drawn where it is placed, so it matches the bar's own under a large title
 * (§0 R-6): a 44 pt capsule of Liquid Glass (C147), the magnifier
 * the system field's own, in the 22 pt column the system's field gives it (so
 * the placeholder starts where the bar's does, AD2-15), the placeholder in the secondary
 * role (ending in an ellipsis when it does not fit) and the system clear button while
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
  // The system's own search field grows with the text (about a third taller at the largest size), so this one does too: one height on a page (AD0-1).
  const { fontScale } = useWindowDimensions();
  const height = theme.size.control.search * Math.max(1, fontScale);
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
          minHeight: height,
          flexDirection: "row",
          alignItems: "center",
          gap: theme.spacing[1.5],
          paddingHorizontal: theme.spacing[3],
        }}
      >
        {/* The field's material is Liquid Glass (C147): the system's, behind the input. */}
        <GlassPlate radius={theme.radius.control} />
        <Magnifier />
        {props.value === "" ? <Placeholder words={props.placeholder} /> : null}
        <TextInput
          ref={input}
          accessibilityLabel={props.placeholder}
          // The words are the kit's own, drawn above; the input keeps them for the system, unseen.
          placeholder={props.placeholder}
          placeholderTextColor="transparent"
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
