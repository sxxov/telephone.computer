import { Host, Switch } from "@expo/ui";
import { View } from "react-native";
import { useTheme } from "../theme/useTheme";

export type ToggleRowProps = {
  /** Drawn and read by the native control. */
  label: string;
  value: boolean;
  onValueChange: (value: boolean) => void;
  disabled?: boolean;
};

/**
 * A labelled switch row for a ListGroup: the native SwiftUI toggle on iOS and
 * the Material 3 Jetpack Compose switch on Android, through @expo/ui, tinted
 * from the app colour.
 */
export function ToggleRow(props: r<ToggleRowProps>) {
  const theme = useTheme();
  return (
    <View
      style={{
        minHeight: theme.size.row,
        justifyContent: "center",
        paddingHorizontal: theme.space.lg,
      }}
    >
      <Host
        matchContents={{ vertical: true }}
        colorScheme="light"
        seedColor={theme.colors.tint}
      >
        <Switch
          label={props.label}
          value={props.value}
          onValueChange={props.onValueChange}
          disabled={props.disabled === true}
        />
      </Host>
    </View>
  );
}
