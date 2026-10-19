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
      <IconTile round icon={props.icon} size={theme.size.hit} />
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
  return (
    <StepFrame
      close={{ label: "Close", onPress: props.onClose }}
      primary={{ label: "Continue", onPress: props.onContinue }}
    >
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={{
          paddingTop: theme.space.xl,
          paddingBottom: bottom,
          paddingHorizontal: theme.space.lg,
          gap: theme.space.xxl,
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
