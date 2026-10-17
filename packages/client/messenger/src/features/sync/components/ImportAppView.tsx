import { View } from "react-native";
import { Icon } from "../../../ui/components/Icon";
import { NetworkTile } from "../../../ui/components/NetworkTile";
import { ProgressBar } from "../../../ui/components/ProgressBar";
import { Text } from "../../../ui/components/Text";
import { useTheme } from "../../../ui/theme/useTheme";
import { countsText, shareText } from "../import-progress";
import type { PhoneImport } from "../phone-import";

/**
 * One linked app's import onto the phone (FTUE08, C131): its tile and name,
 * the phase on the trailing side (a check once it is done), the counts, and a
 * native progress bar that is indeterminate until chats start to arrive. An
 * import that is stuck past its budget says why and what to do, in place of
 * a bar that would only go on spinning.
 */
export function ImportAppView(props: r<{ app: PhoneImport }>) {
  const theme = useTheme();
  const { app } = props;
  const share = shareText(app);
  const counts = countsText(app);
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "flex-start",
        gap: theme.space.md,
        paddingHorizontal: theme.space.lg,
        paddingVertical: theme.space.md,
      }}
    >
      <NetworkTile network={app.network} />
      <View style={{ flex: 1, minWidth: 0, gap: theme.space.xs }}>
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            gap: theme.space.sm,
          }}
        >
          <Text role="body">{app.name}</Text>
          {app.done ? (
            <Icon name="check" size={18} color="primary" label="Imported" />
          ) : (
            <Text role="callout" color="mutedForeground">
              {share === null ? app.phaseLabel : `${app.phaseLabel} · ${share}`}
            </Text>
          )}
        </View>
        {counts !== "" && (
          <Text role="caption" color="mutedForeground">
            {counts}
          </Text>
        )}
        {app.stuck === null ? (
          <ProgressBar
            value={app.fraction}
            label={app.label}
            layout={{ marginTop: theme.space.xs }}
          />
        ) : (
          <View accessible style={{ gap: theme.space.xs }}>
            <Text role="callout" color="failure">
              {app.stuck.reason}
            </Text>
            <Text role="callout" color="mutedForeground">
              {app.stuck.fix}
            </Text>
          </View>
        )}
      </View>
    </View>
  );
}
