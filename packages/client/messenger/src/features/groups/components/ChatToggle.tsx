import { Pressable, StyleSheet, Text } from "react-native";

/**
 * Adds a chat to a group or removes it. `included` is null while the
 * group's chats are still being read.
 */
export function ChatToggle(
  props: r<{
    title: string;
    included: boolean | null;
    disabled: boolean;
    onPress: () => void;
  }>,
) {
  const label =
    props.included === null ? "Checking" : props.included ? "Remove" : "Add";
  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityLabel={`${props.title} in this group`}
      accessibilityState={{
        checked: props.included ?? false,
        disabled: props.disabled || props.included === null,
      }}
      disabled={props.disabled || props.included === null}
      onPress={props.onPress}
      style={styles.toggle}
    >
      <Text style={styles.text}>
        {props.included === true ? "In this group · " : ""}
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  toggle: {
    alignSelf: "flex-start",
    minHeight: 44,
    justifyContent: "center",
    marginTop: 4,
    paddingHorizontal: 12,
    borderRadius: 8,
    backgroundColor: "#f1f4f6",
  },
  text: { color: "#204d75", fontSize: 15, fontWeight: "600" },
});
