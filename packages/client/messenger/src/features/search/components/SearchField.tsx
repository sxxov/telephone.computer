import { StyleSheet, TextInput } from "react-native";

export type SearchFieldProps = {
  label: string;
  placeholder: string;
  maxLength: number;
  /** The text typed so far, as the screen holds it. */
  value: string;
  onChange: (value: string) => void;
  /** Searches for the field's text, trimmed. */
  onSubmit: (query: string) => void;
  autoFocus?: boolean;
};

/**
 * A search box that searches when submitted, not on every keystroke. The
 * query is the field's own text when it is submitted: on a busy phone the
 * submit can reach the app together with the last keystrokes, before the
 * screen has drawn them, so the screen's copy of the text can still be
 * behind.
 */
export function SearchField(props: r<SearchFieldProps>) {
  return (
    <TextInput
      accessibilityLabel={props.label}
      autoCorrect={false}
      autoFocus={props.autoFocus ?? false}
      clearButtonMode="while-editing"
      maxLength={props.maxLength}
      onChangeText={props.onChange}
      onSubmitEditing={(event: r<{ nativeEvent: { text: string } }>) =>
        props.onSubmit(event.nativeEvent.text.trim())
      }
      placeholder={props.placeholder}
      returnKeyType="search"
      style={styles.input}
      value={props.value}
    />
  );
}

const styles = StyleSheet.create({
  input: {
    minHeight: 44,
    marginTop: 12,
    paddingHorizontal: 12,
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: "#8a979f",
    color: "#101820",
    fontSize: 17,
  },
});
