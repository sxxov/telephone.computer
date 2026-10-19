import { View } from "react-native";
import { ActivityLabel } from "../../../../ui/components/ActivityLabel";
import { SecondaryButton } from "../../../../ui/components/SecondaryButton";
import { Text } from "../../../../ui/components/Text";
import { ToggleRow } from "../../../../ui/components/ToggleRow";
import { useTheme } from "../../../../ui/theme/useTheme";

export type SelectAllRowProps = {
  /** Select All is on: every chat, including chats linked later. */
  all: boolean;
  onToggle: (all: boolean) => void;
};

/** The Select All switch, and what it means under it. */
export function SelectAllRow(props: r<SelectAllRowProps>) {
  const theme = useTheme();
  return (
    <View
      style={{ marginHorizontal: theme.space.lg, marginTop: theme.space.md }}
    >
      <View
        style={{
          backgroundColor: theme.tokens.card,
          borderRadius: theme.radius.card,
        }}
      >
        <ToggleRow
          label="Select all chats"
          value={props.all}
          onValueChange={props.onToggle}
        />
      </View>
      <View
        style={{
          paddingHorizontal: theme.space.lg,
          paddingTop: theme.space.sm,
        }}
      >
        <Text role="caption" color="mutedForeground">
          Includes every chat on this phone, and chats you link later
        </Text>
      </View>
    </View>
  );
}

/** Under the last letter while the rest of the chats are read, or when a page failed. */
export function ReadingFooter(
  props: r<{ reading: "done" | "reading" | "failed"; onRetry: () => void }>,
) {
  const theme = useTheme();
  if (props.reading === "done") return null;
  return props.reading === "reading" ? (
    <ActivityLabel
      label="Reading more chats…"
      role="caption"
      layout={{ margin: theme.space.lg }}
    />
  ) : (
    <SecondaryButton
      variant="text"
      label="Could not read all chats. Try again"
      onPress={props.onRetry}
    />
  );
}

/** What an empty list says: the chats still being read, no match for the search, or no chats. */
export function ChooserEmpty(
  props: r<{ reading: "done" | "reading" | "failed"; query: string }>,
) {
  const theme = useTheme();
  if (props.reading === "reading")
    return (
      <ActivityLabel
        label="Reading your chats…"
        layout={{ margin: theme.space.xl }}
      />
    );
  return (
    <View style={{ padding: theme.space.xl }}>
      <Text role="callout" color="mutedForeground" center>
        {props.query.trim() === ""
          ? "No chats on this phone yet."
          : "No chats match your search."}
      </Text>
    </View>
  );
}
