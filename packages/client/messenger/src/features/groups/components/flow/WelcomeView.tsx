import { ScrollView, View } from "react-native";
import { IconTile } from "../../../../ui/components/IconTile";
import { Text } from "../../../../ui/components/Text";
import type { IconName } from "../../../../ui/icons";
import { useTheme } from "../../../../ui/theme/useTheme";
import { SpaceIllustration } from "./SpaceIllustration";
import { StepFrame, useFrameBottom } from "./StepFrame";

/** What a Space gives, in the order the welcome lists it. */
export const BENEFITS: readonly { icon: IconName; text: string }[] = [
  { icon: "people", text: "Share memories with family or teammates" },
  {
    icon: "memory",
    text: "Better reply suggestions from what your Space knows",
  },
  { icon: "lock", text: "Only memories are kept, never your messages" },
];

/**
 * One benefit: its glyph and the words. Android puts the glyph in M3
 * Expressive's hero shape (the 12-sided cookie of a first-run benefit list,
 * ui.md 1.10); iOS keeps the circle.
 */
function Benefit(props: r<{ icon: IconName; text: string }>) {
  const theme = useTheme();
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: theme.space.lg,
      }}
    >
      <IconTile
        round
        icon={props.icon}
        size={theme.size.hit}
        shape={{ role: "hero" }}
      />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text role="body">{props.text}</Text>
      </View>
    </View>
  );
}

export type WelcomeViewProps = {
  onClose: () => void;
  onContinue: () => void;
};

/**
 * Step 0: what a Space is, before the four steps that make one. The title is
 * the native large title ("Create a Space"); Close is the system's button in
 * the bar, and Continue the kit's bottom action (its one rule for the area,
 * DR-01). The benefits are body text, none of it bold (C137), on the 4 pt
 * grid: the picture, then the benefits 16 apart.
 */
export function WelcomeView(props: r<WelcomeViewProps>) {
  const theme = useTheme();
  const bottom = useFrameBottom();
  // Android: the picture starts 8 dp under the small top app bar (its own shapes leave room above them), and the
  // benefits sit 32 dp under it, on the 4 dp grid (ui.md 1.10).
  const android = theme.platform === "android";
  return (
    <StepFrame
      close={{ label: "Close", onPress: props.onClose }}
      primary={{ label: "Continue", onPress: props.onContinue }}
    >
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={{
          paddingTop: android ? theme.space.sm : theme.space.xl,
          paddingBottom: bottom,
          paddingHorizontal: theme.space.lg,
          gap: android ? theme.space.xxxl : theme.space.xxl,
        }}
      >
        <SpaceIllustration />
        <View style={{ gap: theme.space.lg }}>
          {BENEFITS.map((benefit: r<(typeof BENEFITS)[number]>) => (
            <Benefit key={benefit.text} {...benefit} />
          ))}
        </View>
      </ScrollView>
    </StepFrame>
  );
}
