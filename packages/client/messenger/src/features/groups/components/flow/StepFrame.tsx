import { Stack } from "expo-router";
import type { ReactNode } from "react";
import { View } from "react-native";
import {
  BottomAction,
  useActionInset,
  type BottomActionProps,
} from "../../../../ui/components/BottomAction";
import { StepProgress } from "../../../../ui/components/StepProgress";
import { useBarButton } from "../../../../ui/shell/BarButton";
import { BAR_SYMBOL_SIZE, useNativeSymbol } from "../../../../ui/symbols";
import { useTheme } from "../../../../ui/theme/useTheme";
import { FormProgress } from "../../../../ui/form/FormProgress";
import { FormSection } from "../../../../ui/form/FormSection";
import { STEP_COUNT, stepLabel, stepNumber, type FlowStep } from "../../steps";

type Control = { label: string; onPress: () => void };

export type StepFrameProps = {
  /** A Close button at the start of the bar, for the screen that has no back to go to. */
  close?: Control;
  /** A word at the end of the bar: "Skip", "Not now". */
  trailing?: Control;
  /** The overflow menu at the very end of the bar (kebab on Android, ellipsis on iOS): quiet actions. */
  menu?: readonly Control[];
  /** The screen's one primary button; a screen with none (a Space) leaves it out. */
  primary?: BottomActionProps["primary"];
  secondary?: NonNullable<BottomActionProps["secondary"]>;
  children: ReactNode;
};

/** The system's Close button, in the bar's leading side. */
function CloseButton(props: r<Control>) {
  const button = useBarButton({
    label: props.label,
    icon: "close",
    onPress: props.onPress,
  });
  return <Stack.Toolbar placement="left">{button}</Stack.Toolbar>;
}

/** The bar's overflow menu: the system's menu of text items behind the platform's "more" symbol. */
function OverflowMenu(props: r<{ items: readonly Control[] }>) {
  const ios = useTheme().platform === "ios";
  const symbol = useNativeSymbol("kebab", BAR_SYMBOL_SIZE, "foreground");
  const icon = ios ? symbol.ios : symbol.android;
  if (icon === null) return null;
  return (
    <Stack.Toolbar.Menu icon={icon} accessibilityLabel="More options">
      {props.items.map((item: r<Control>) => (
        <Stack.Toolbar.MenuAction key={item.label} onPress={item.onPress}>
          {item.label}
        </Stack.Toolbar.MenuAction>
      ))}
    </Stack.Toolbar.Menu>
  );
}

/**
 * The frame of each screen of the new Space flow, under the native bar (the
 * title, the back button and the large title are the stack's): the page, the
 * bar's own buttons and the bottom action. A screen sets its bar buttons here,
 * because what they do depends on the screen.
 */
export function StepFrame(props: r<StepFrameProps>) {
  const theme = useTheme();
  return (
    <View style={{ flex: 1, backgroundColor: theme.tokens.backgroundList }}>
      {props.close !== undefined && <CloseButton {...props.close} />}
      {(props.trailing !== undefined || props.menu !== undefined) && (
        <Stack.Toolbar placement="right">
          {props.trailing !== undefined && (
            <Stack.Toolbar.Button onPress={props.trailing.onPress}>
              {props.trailing.label}
            </Stack.Toolbar.Button>
          )}
          {props.menu !== undefined && <OverflowMenu items={props.menu} />}
        </Stack.Toolbar>
      )}
      {props.children}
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

/** How much room a screen's scrolled content leaves at the bottom for the bottom action. */
export function useFrameBottom(secondary: "glass" | "text" | null = null) {
  return useActionInset(secondary) + useTheme().space.lg;
}

/** "Step 2 of 4" under the native large title: a native progress bar with the words. */
export function StepHeading(props: r<{ step: FlowStep }>) {
  const theme = useTheme();
  return (
    <StepProgress
      step={stepNumber(props.step)}
      total={STEP_COUNT}
      layout={{
        marginHorizontal: theme.space.lg,
        marginTop: theme.space.md,
        marginBottom: theme.space.lg,
      }}
    />
  );
}

/** The same line inside a native form: its first section, a progress row. */
export function StepProgressSection(props: r<{ step: FlowStep }>) {
  return (
    <FormSection>
      <FormProgress
        title={stepLabel(props.step)}
        fraction={stepNumber(props.step) / STEP_COUNT}
      />
    </FormSection>
  );
}
