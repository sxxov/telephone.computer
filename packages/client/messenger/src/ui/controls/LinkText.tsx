import { Text as TextView } from "react-native";
import { useTheme } from "../theme/useTheme";

export type LinkTextProps = {
  label: string;
  onPress: () => void;
  /** What following it does, when the words do not say: "Opens in your browser". */
  accessibilityHint?: string;
};

/**
 * A link inside prose: put it inside a `Text`, whose style it takes. Stub:
 * the accent colour and an underline; UL-11 gives it the 44 pt / 48 dp target.
 */
export function LinkText(props: r<LinkTextProps>) {
  const theme = useTheme();
  return (
    <TextView
      accessibilityRole="link"
      {...(props.accessibilityHint === undefined
        ? {}
        : { accessibilityHint: props.accessibilityHint })}
      onPress={props.onPress}
      style={{
        color: theme.color.accent.fill,
        textDecorationLine: "underline",
      }}
    >
      {props.label}
    </TextView>
  );
}
