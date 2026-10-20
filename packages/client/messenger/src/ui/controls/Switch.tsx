import { Host, Switch as Toggle } from "@expo/ui";
import { useTheme } from "../theme/useTheme";

export type SwitchProps = {
  value: boolean;
  onChange: (value: boolean) => void;
  /** What it turns on or off, for a screen reader: "Notifications". */
  accessibilityLabel: string;
  disabled?: boolean;
};

/** An on/off control. Stub: the `@expo/ui` switch; UL-11 sets its colours and hosts. */
export function Switch(props: r<SwitchProps>) {
  const theme = useTheme();
  return (
    <Host matchContents colorScheme={theme.scheme}>
      <Toggle
        value={props.value}
        onValueChange={props.onChange}
        disabled={props.disabled === true}
        label={props.accessibilityLabel}
      />
    </Host>
  );
}
