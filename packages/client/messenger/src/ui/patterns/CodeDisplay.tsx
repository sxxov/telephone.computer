import { useState } from "react";
import { View } from "react-native";
import { copyText } from "../../lib/platform/clipboard";
import { IconButton } from "../controls/IconButton";
import { useNow } from "../hooks/useNow";
import { Icon } from "../primitives/Icon";
import { Surface } from "../primitives/Surface";
import { Text } from "../primitives/Text";
import { useTheme } from "../theme/useTheme";
import { CODE_WORDS, countdown, spelled } from "./copy";

export type CodeDisplayProps = {
  /** The code, as the person types it elsewhere. */
  value: string;
  /** What the copy button says to a screen reader: "Copy code". */
  copyLabel: string;
  /** Called once the kit has put the code on the clipboard and said so. */
  onCopy?: () => void;
  /** When the code stops working, in milliseconds since the epoch; the kit counts down to it. */
  expiresAt?: number;
};

/**
 * Copies the code and says so: the copy glyph becomes a check until the code
 * changes. A copy the system would not take is reported by `copyText` and
 * is not said to be copied.
 */
function useCopied(value: string, onCopy: (() => void) | undefined) {
  // The code that was copied: a new code is not copied until it is.
  const [copied, setCopied] = useState<string | null>(null);
  const copy = async () => {
    if (!(await copyText(value))) return;
    setCopied(value);
    onCopy?.();
  };
  return { copied: copied === value, copy: () => void copy() };
}

/** The time left, read again every second while it runs: "Expires in 2:41", then "Code expired". */
function Countdown(props: r<{ expiresAt: number }>) {
  const theme = useTheme();
  const now = useNow(true);
  const left = props.expiresAt - now;
  return (
    <View
      accessibilityLiveRegion="polite"
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: theme.spacing[1.5],
      }}
    >
      <Icon name="timer" size="supporting" tone="secondary" />
      <Text textStyle="supporting" tone="secondary">
        {left > 0 ? countdown(left) : CODE_WORDS.expired}
      </Text>
    </View>
  );
}

/**
 * A code the person reads out or types elsewhere (the WhatsApp link code), on
 * a raised card with the same room above and below (R3-05): the code in the
 * large title's size in the fixed-width face (the display style is for one
 * big number, and nine characters of it would not fit), centred between the copy button and an
 * equal space, so it stays in the middle; under it, its countdown. The copy
 * glyph becomes a check once copied (DC-31). A screen reader hears the code
 * one character at a time.
 */
export function CodeDisplay(props: r<CodeDisplayProps>) {
  const theme = useTheme();
  const { copied, copy } = useCopied(props.value, props.onCopy);
  return (
    <Surface level="raised">
      <View
        style={{
          paddingVertical: theme.spacing[5],
          paddingHorizontal: theme.spacing[2],
          alignItems: "center",
          gap: theme.spacing[3],
        }}
      >
        <View
          style={{ flexDirection: "row", alignItems: "center", width: "100%" }}
        >
          {/* As wide as the copy button, so the code stays in the middle. */}
          <View style={{ width: theme.size.hit }} />
          <View
            accessible
            accessibilityRole="text"
            accessibilityLabel={spelled(props.value)}
            style={{ flex: 1, minWidth: 0 }}
          >
            <Text textStyle="screenTitle" mono selectable align="center">
              {props.value}
            </Text>
          </View>
          <IconButton
            icon={copied ? "check" : "copy"}
            accessibilityLabel={copied ? CODE_WORDS.copied : props.copyLabel}
            emphasis="tertiary"
            onPress={copy}
          />
        </View>
        {props.expiresAt === undefined ? null : (
          <Countdown expiresAt={props.expiresAt} />
        )}
      </View>
    </Surface>
  );
}
