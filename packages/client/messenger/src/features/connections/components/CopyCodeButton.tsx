import { Pressable } from "react-native";
import { Icon } from "../../../ui/components/Icon";
import { pressFeedback } from "../../../ui/components/press";
import { useTheme } from "../../../ui/theme/useTheme";
import { useCopyCode } from "./copy-code";

/**
 * The copy icon at the end of the code's row (DR-04, `781ec1bc`): an icon
 * button the size of the platform's touch target. The glyph becomes a check
 * once the code is copied, and a screen reader hears the same.
 */
export function CopyCodeButton(props: r<{ code: string }>) {
  const theme = useTheme();
  const { copied, pending, copy } = useCopyCode(props.code);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={copied ? "Code copied" : "Copy code"}
      disabled={pending}
      onPress={copy}
      {...pressFeedback(
        theme,
        {
          width: theme.size.hit,
          height: theme.size.hit,
          borderRadius: theme.size.hit / 2,
          alignItems: "center",
          justifyContent: "center",
        },
        { borderless: true },
      )}
    >
      <Icon name={copied ? "check" : "copy"} />
    </Pressable>
  );
}
