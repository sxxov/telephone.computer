import type { ReactNode } from "react";
import { View } from "react-native";
import {
  BottomAction,
  useActionInset,
  type BottomActionProps,
} from "../../../../ui/components/BottomAction";
import { StepProgress } from "../../../../ui/components/StepProgress";
import { Text } from "../../../../ui/components/Text";
import type { IconName } from "../../../../ui/icons";
import {
  ScreenHeader,
  useHeaderInset,
} from "../../../../ui/shell/ScreenHeader";
import { useTheme } from "../../../../ui/theme/useTheme";
import { STEP_COUNT, stepNumber, type FlowStep } from "../../steps";

type Control = { label: string; onPress: () => void };

export type StepFrameProps = {
  /** The app bar's title on Android; iOS draws the large title in the content. */
  title?: string;
  /** The back or close control on the left. */
  leading?: Control & { icon: IconName };
  /** A word or an icon on the right: "Skip", "Not now", Close. */
  trailing?: Control & { icon?: IconName; text?: string; glass?: boolean };
  /** The screen's one primary button; a screen with none (a Space) leaves it out. */
  primary?: BottomActionProps["primary"];
  secondary?: NonNullable<BottomActionProps["secondary"]>;
  children: ReactNode;
};

/**
 * The frame of each screen of the new Space flow: the page, its floating
 * header and its bottom action. The content comes first on iOS, so the header
 * floats over it, and after the header on Android, whose app bar takes its
 * own row.
 */
export function StepFrame(props: r<StepFrameProps>) {
  const theme = useTheme();
  const ios = theme.platform === "ios";
  const header = (
    <ScreenHeader
      {...(ios || props.title === undefined ? {} : { title: props.title })}
      {...(props.leading === undefined ? {} : { leading: props.leading })}
      {...(props.trailing === undefined ? {} : { trailing: [props.trailing] })}
    />
  );
  return (
    <View style={{ flex: 1, backgroundColor: theme.colors.page }}>
      {!ios && header}
      {props.children}
      {ios && header}
      {props.primary !== undefined && (
        <BottomAction
          primary={props.primary}
          {...(props.secondary === undefined
            ? {}
            : { secondary: props.secondary })}
        />
      )}
    </View>
  );
}

/** How much a screen's content leaves free at the top and bottom of the frame. */
export function useFrameInsets(secondary: "glass" | "text" | null = null) {
  const theme = useTheme();
  return {
    top: useHeaderInset(),
    bottom: useActionInset(secondary) + theme.space.lg,
  };
}

export type StepHeadingProps = {
  title: string;
  /** The step this is; the bar counts it from 1. */
  step: FlowStep;
};

/**
 * The top of a numbered step: the large title on iOS (Android has it in the
 * app bar) and the progress bar with "Step 2 of 4" under it.
 */
export function StepHeading(props: r<StepHeadingProps>) {
  const theme = useTheme();
  const ios = theme.platform === "ios";
  return (
    <View style={{ paddingHorizontal: theme.space.xl }}>
      {ios && (
        <Text role="largeTitle" header>
          {props.title}
        </Text>
      )}
      <StepProgress
        step={stepNumber(props.step)}
        total={STEP_COUNT}
        layout={{ marginTop: ios ? theme.space.sm : theme.space.xs }}
      />
    </View>
  );
}
