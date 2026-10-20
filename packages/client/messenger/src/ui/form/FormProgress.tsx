import {
  Column,
  LinearProgressIndicator,
  ListItem,
  Text as ComposeText,
} from "@expo/ui/jetpack-compose";
import {
  fillMaxWidth,
  padding,
  semantics,
} from "@expo/ui/jetpack-compose/modifiers";
import { ProgressView, Text, VStack } from "@expo/ui/swift-ui";
import {
  accessibilityLabel,
  font,
  foregroundStyle,
  progressViewStyle,
  tint,
} from "@expo/ui/swift-ui/modifiers";
import { androidColor } from "../components/nativeModifiers";
import { percentOf } from "../components/ProgressBar";
import { useTheme } from "../theme/useTheme";

/** Android: the room, in dp, between the words and the bar under them. */
const BAR_GAP = 8;

export type FormProgressProps = {
  /** What the bar measures, drawn above it: "1,240 of 18,000 messages read". */
  title: string;
  /** From 0 to 1; null while it is not known (the bar waits). */
  fraction: number | null;
  /** A line under the bar: "12 messages could not be read". */
  note?: string | null;
};

/**
 * @deprecated Use the kit's `Progress` or `StepProgress` (`src/ui/feedback`, UL-15). Kept until the screen cards move its users.
 *
 * A progress row: the system `ProgressView` on iOS and Material 3's linear
 * progress indicator on Android, under the words that say what is measured,
 * as one element for a screen reader with the percentage.
 */
export function FormProgress(props: r<FormProgressProps>) {
  const theme = useTheme();
  const { tokens } = theme;
  const label =
    props.fraction === null
      ? props.title
      : `${props.title}, ${String(percentOf(props.fraction))} percent`;
  const note = props.note ?? undefined;
  if (theme.platform === "ios")
    return (
      <VStack
        alignment="leading"
        spacing={6}
        // VoiceOver reads the row as one element, so the line under the bar (the import's counts) is in its label too (DR-09).
        modifiers={[
          accessibilityLabel(note === undefined ? label : `${label}, ${note}`),
        ]}
      >
        <Text>{props.title}</Text>
        <ProgressView
          {...(props.fraction === null ? {} : { value: props.fraction })}
          modifiers={[progressViewStyle("linear"), tint(tokens.primary)]}
        />
        {note !== undefined && (
          <Text
            modifiers={[
              font({ textStyle: "footnote" }),
              foregroundStyle(tokens.mutedForeground),
            ]}
          >
            {note}
          </Text>
        )}
      </VStack>
    );
  return (
    <ListItem
      colors={{
        containerColor: "transparent",
        supportingContentColor: tokens.mutedForeground,
      }}
      modifiers={[semantics({ contentDescription: label })]}
    >
      <ListItem.HeadlineContent>
        <ComposeText>{props.title}</ComposeText>
      </ListItem.HeadlineContent>
      <ListItem.SupportingContent>
        <Column modifiers={[padding(0, BAR_GAP, 0, 0)]}>
          <LinearProgressIndicator
            {...(props.fraction === null ? {} : { progress: props.fraction })}
            color={androidColor(tokens.primary)}
            trackColor={androidColor(tokens.muted)}
            modifiers={[fillMaxWidth()]}
          />
          {/* The counts sit apart from the bar, in bodySmall, as iOS spaces its footnote (DR-16, `fd669a8f`). */}
          {note !== undefined && (
            <ComposeText
              style={{ typography: "bodySmall" }}
              modifiers={[padding(0, BAR_GAP, 0, 0)]}
            >
              {note}
            </ComposeText>
          )}
        </Column>
      </ListItem.SupportingContent>
    </ListItem>
  );
}
