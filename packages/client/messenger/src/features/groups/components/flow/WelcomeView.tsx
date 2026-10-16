import { ScrollView, View } from "react-native";
import { GlassSurface } from "../../../../ui/components/GlassSurface";
import { Icon } from "../../../../ui/components/Icon";
import { Text } from "../../../../ui/components/Text";
import type { IconName } from "../../../../ui/icons";
import { useTheme } from "../../../../ui/theme/useTheme";
import { SpaceIllustration } from "./SpaceIllustration";
import { StepFrame, useFrameInsets } from "./StepFrame";

/** What a Space gives, in the order the welcome lists it. */
export const BENEFITS: readonly { icon: IconName; text: string }[] = [
  { icon: "people", text: "Share memories with family or teammates" },
  {
    icon: "memory",
    text: "Better reply suggestions from what your Space knows",
  },
  { icon: "lock", text: "Your messages stay on your phone" },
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
      <GlassSurface radius={theme.radius.capsule}>
        <View
          style={{
            width: 44,
            height: 44,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Icon name={props.icon} color="tint" />
        </View>
      </GlassSurface>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text role="headline">{props.text}</Text>
      </View>
    </View>
  );
}

export type WelcomeViewProps = {
  onClose: () => void;
  onContinue: () => void;
};

/** Step 0: what a Space is, before the four steps that make one. */
export function WelcomeView(props: r<WelcomeViewProps>) {
  const theme = useTheme();
  const inset = useFrameInsets();
  return (
    <StepFrame
      trailing={{ label: "Close", icon: "close", onPress: props.onClose }}
      primary={{ label: "Continue", onPress: props.onContinue }}
    >
      <ScrollView
        contentContainerStyle={{
          paddingTop: inset.top,
          paddingBottom: inset.bottom,
          paddingHorizontal: theme.space.lg,
          gap: theme.space.xxl,
        }}
      >
        <SpaceIllustration />
        <Text role="largeTitle" center header>
          Create a Space
        </Text>
        <View
          style={{ gap: theme.space.xl, paddingHorizontal: theme.space.sm }}
        >
          {BENEFITS.map((benefit: r<(typeof BENEFITS)[number]>) => (
            <Benefit key={benefit.text} {...benefit} />
          ))}
        </View>
      </ScrollView>
    </StepFrame>
  );
}
