import { Pressable, TextInput, View } from "react-native";
import { withAlpha } from "../theme/color";
import type { Theme } from "../theme/theme";
import { useTheme } from "../theme/useTheme";
import { hitSlopFor } from "./hit";
import { Icon } from "./Icon";
import type { Layout } from "./layout";
import { pressFeedback } from "./press";
import { Text } from "./Text";

/** The glyph in the field and the clear button's. */
const FIELD_ICON = 20;
const CLEAR_ICON = 18;
/** The scope token's height: a chip inside the field. */
const TOKEN_HEIGHT = 28;
/** The clear button is a full touch target. */
const CLEAR_SIZE = 44;

export type SearchFieldProps = {
  /** What a screen reader calls the field. */
  label: string;
  placeholder: string;
  /** The text typed so far, as the screen holds it. */
  value: string;
  onChange: (text: string) => void;
  /** Searches for the field's own text, trimmed. */
  onSubmit: (text: string) => void;
  /** Empties the field; its button shows only while the field has text. */
  onClear: () => void;
  maxLength: number;
  /** A fixed scope shown before the text, such as the chat's name; it cannot be removed. */
  token?: string;
  autoFocus?: boolean;
  layout?: Layout | undefined;
};

function ScopeToken(props: r<{ theme: Theme; name: string }>) {
  const { theme } = props;
  const ios = theme.platform === "ios";
  return (
    <View
      accessible
      accessibilityRole="text"
      accessibilityLabel={`Searching in ${props.name}`}
      style={{
        maxWidth: "45%",
        height: TOKEN_HEIGHT,
        borderRadius: TOKEN_HEIGHT / 2,
        paddingHorizontal: theme.space.md - 2,
        justifyContent: "center",
        backgroundColor: ios
          ? withAlpha(theme.colors.tint, 0.12)
          : theme.colors.tintContainer,
      }}
    >
      <Text
        role="callout"
        strong
        color={ios ? "tint" : "onTintContainer"}
        numberOfLines={1}
      >
        {props.name}
      </Text>
    </View>
  );
}

/**
 * The search field: a fill capsule on iOS, Material's 56 pt search bar on
 * Android, with a Search glyph, the text, a Clear button while there is
 * text, and an optional fixed scope token. It searches when submitted, not on
 * each keystroke, and the query is the field's own text at that moment: on a
 * busy phone the submit can reach the app together with the last keystrokes,
 * before the screen has drawn them, so the screen's copy can still be behind.
 */
export function SearchField(props: r<SearchFieldProps>) {
  const theme = useTheme();
  const ios = theme.platform === "ios";
  const height = theme.size.field;
  const { maxFontSizeMultiplier, ...body } = theme.type.body;
  return (
    <View
      style={[
        {
          minHeight: height,
          flexDirection: "row",
          alignItems: "center",
          gap: theme.space.sm,
          paddingLeft: ios ? theme.space.md + 2 : theme.space.lg,
          borderRadius: height / 2,
          backgroundColor: theme.colors.fill,
        },
        props.layout,
      ]}
    >
      <Icon name="search" size={FIELD_ICON} color="labelSecondary" />
      {props.token !== undefined && (
        <ScopeToken theme={theme} name={props.token} />
      )}
      <TextInput
        accessibilityLabel={props.label}
        autoCorrect={false}
        autoFocus={props.autoFocus ?? false}
        maxFontSizeMultiplier={maxFontSizeMultiplier}
        maxLength={props.maxLength}
        onChangeText={props.onChange}
        onSubmitEditing={(event: r<{ nativeEvent: { text: string } }>) =>
          props.onSubmit(event.nativeEvent.text.trim())
        }
        placeholder={props.placeholder}
        placeholderTextColor={theme.colors.labelSecondary}
        returnKeyType="search"
        selectionColor={theme.colors.tint}
        style={[
          body,
          {
            flex: 1,
            minWidth: 0,
            alignSelf: "stretch",
            paddingVertical: 0,
            color: theme.colors.label,
          },
        ]}
        value={props.value}
      />
      {props.value === "" ? (
        <View style={{ width: theme.space.sm }} />
      ) : (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Clear search"
          hitSlop={hitSlopFor({ width: CLEAR_SIZE, height: CLEAR_SIZE })}
          onPress={props.onClear}
          {...pressFeedback(theme, {
            width: CLEAR_SIZE,
            height: CLEAR_SIZE,
            alignItems: "center",
            justifyContent: "center",
          })}
        >
          <Icon name="clear" size={CLEAR_ICON} color="labelSecondary" />
        </Pressable>
      )}
    </View>
  );
}
