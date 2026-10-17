import { Host, Switch } from "@expo/ui";
import type { ReactNode } from "react";
import { View } from "react-native";
import { useTheme } from "../theme/useTheme";

export type ToggleRowProps = {
  /** Drawn and read by the native control. */
  label: string;
  value: boolean;
  onValueChange: (value: boolean) => void;
  disabled?: boolean;
  /** An icon tile, as on a ListRow. */
  leading?: ReactNode;
};

/**
 * A labelled switch row for a ListGroup: the native SwiftUI toggle on iOS and
 * the Material 3 Jetpack Compose switch on Android, through @expo/ui, tinted
 * from the app colour and in the system appearance.
 */
export function ToggleRow(props: r<ToggleRowProps>) {
  const theme = useTheme();
  return (
    <View
      style={{
        minHeight: theme.size.row,
        flexDirection: "row",
        alignItems: "center",
        gap: theme.platform === "ios" ? 14 : theme.space.lg,
        paddingHorizontal: theme.space.lg,
      }}
    >
      {props.leading}
      <View style={{ flex: 1, minWidth: 0 }}>
        <Host
          matchContents={{ vertical: true }}
          colorScheme={theme.scheme}
          seedColor={theme.seed}
        >
          <Switch
            label={props.label}
            value={props.value}
            onValueChange={props.onValueChange}
            disabled={props.disabled === true}
          />
        </Host>
      </View>
    </View>
  );
}
