import { View } from "react-native";
import { ProgressBar } from "../../../ui/components/ProgressBar";
import { Text } from "../../../ui/components/Text";
import { useTheme } from "../../../ui/theme/useTheme";
import type { MemoryProgress } from "../memory-progress";

/**
 * How far the reading of messages for memories has come (C131): its line
 * ("1,240 of 18,000 messages read"), a native progress bar that is
 * indeterminate until the first message is found, and the note on any that
 * could not be read. Memories appear as they are found, so it never blocks
 * anything.
 */
export function MemoryProgressView(props: r<{ progress: MemoryProgress }>) {
  const theme = useTheme();
  const { progress } = props;
  return (
    <View style={{ gap: theme.space.sm }}>
      <Text role="callout" color="mutedForeground">
        {progress.text}
      </Text>
      <ProgressBar
        value={progress.state === "waiting" ? null : progress.fraction}
        label="Reading your messages for memories"
      />
      {progress.note !== null && (
        <Text role="caption" color="mutedForeground">
          {progress.note}
        </Text>
      )}
    </View>
  );
}
