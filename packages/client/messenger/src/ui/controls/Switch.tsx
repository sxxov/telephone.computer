import { Switch as ComposeSwitch } from "@expo/ui/jetpack-compose";
import { semantics } from "@expo/ui/jetpack-compose/modifiers";
import { Toggle } from "@expo/ui/swift-ui";
import {
  disabled as disabledModifier,
  labelsHidden,
} from "@expo/ui/swift-ui/modifiers";
import { NativeHost } from "../primitives/NativeHost";
import { useTheme } from "../theme/useTheme";

export type SwitchProps = {
  value: boolean;
  onChange: (value: boolean) => void;
  /** What it turns on or off, for a screen reader: "Notifications". */
  accessibilityLabel: string;
  disabled?: boolean;
};

/**
 * An on/off control: the system toggle on iOS, in its own green (system
 * components keep system colours, C135), its label read but not drawn;
 * Material 3's switch on Android, from the host's monochrome scheme, which
 * the host's seed keeps off the wallpaper's colours.
 */
export function Switch(props: r<SwitchProps>) {
  const theme = useTheme();
  const disabled = props.disabled === true;
  if (theme.platform === "android")
    return (
      <NativeHost
        matchContents={{ horizontal: true }}
        minHeight={theme.size.hit}
      >
        <ComposeSwitch
          value={props.value}
          enabled={!disabled}
          onCheckedChange={props.onChange}
          modifiers={[
            semantics({ contentDescription: props.accessibilityLabel }),
          ]}
        />
      </NativeHost>
    );
  return (
    <NativeHost matchContents>
      <Toggle
        isOn={props.value}
        label={props.accessibilityLabel}
        onIsOnChange={props.onChange}
        modifiers={[
          labelsHidden(),
          ...(disabled ? [disabledModifier(true)] : []),
        ]}
      />
    </NativeHost>
  );
}
