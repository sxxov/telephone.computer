import { Stack } from "expo-router";
import type { ReactNode } from "react";
import { View } from "react-native";
import {
  BottomAction,
  useActionInset,
  type BottomActionProps,
} from "../../../../ui/components/BottomAction";
import { OverflowMenu } from "../../../../ui/components/OverflowMenu";
import { StepProgress } from "../../../../ui/components/StepProgress";
import { useBarButton, useBarTextButton } from "../../../../ui/shell/BarButton";
import { BAR_SYMBOL_SIZE, useNativeSymbol } from "../../../../ui/symbols";
import { useTheme } from "../../../../ui/theme/useTheme";
import { FormPlain } from "../../../../ui/form/FormPlain";
import { FormProgress } from "../../../../ui/form/FormProgress";
import { FormSection } from "../../../../ui/form/FormSection";
import { STEP_COUNT, stepLabel, stepNumber, type FlowStep } from "../../steps";

type Control = { label: string; onPress: () => void };

/** Nothing to do: the stand-in press of a bar word that is not drawn. */
const NOTHING = () => undefined;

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
  /** Android: the purchase's terms, above the buttons in the action area (`BottomAction terms`). */
  terms?: ReactNode;
  /**
   * Android: the page is a grouped list in Google's Settings look (with
   * `FormScreen grouped` and the route's `useBar().grouped`), so the page and
   * the bottom action area take the grouped page's colour.
   */
  grouped?: boolean;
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

/**
 * The bar's overflow menu of text items behind the platform's "more" symbol:
 * the system's menu on iOS, and on Android the kit's M3 Expressive menu
 * (DR-13), not the router's older square-cornered one.
 */
function MoreMenu(props: r<{ items: readonly Control[] }>) {
  const ios = useTheme().platform === "ios";
  const symbol = useNativeSymbol("kebab", BAR_SYMBOL_SIZE, "foreground");
  if (!ios)
    return (
      <OverflowMenu
        inBar
        label="More options"
        items={props.items.map((item: r<Control>) => ({
          key: item.label,
          label: item.label,
        }))}
        onSelect={(key: string) =>
          props.items.find((item: r<Control>) => item.label === key)?.onPress()
        }
      />
    );
  const icon = symbol.ios;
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
  const page =
    props.grouped === true && theme.platform === "android"
      ? "backgroundGrouped"
      : "backgroundList";
  const trailing = useBarTextButton({
    label: props.trailing?.label ?? "",
    onPress: props.trailing?.onPress ?? NOTHING,
  });
  return (
    <View style={{ flex: 1, backgroundColor: theme.tokens[page] }}>
      {props.close !== undefined && <CloseButton {...props.close} />}
      {(props.trailing !== undefined || props.menu !== undefined) && (
        <Stack.Toolbar placement="right">
          {props.trailing !== undefined && trailing}
          {props.menu !== undefined && <MoreMenu items={props.menu} />}
        </Stack.Toolbar>
      )}
      {props.children}
      {props.primary !== undefined && (
        <BottomAction
          primary={props.primary}
          {...(props.secondary === undefined
            ? {}
            : { secondary: props.secondary })}
          page={page}
          terms={props.terms}
        />
      )}
    </View>
  );
}

/** How much room a screen's scrolled content leaves at the bottom for the bottom action. */
export function useFrameBottom(secondary: "glass" | "text" | null = null) {
  return useActionInset(secondary) + useTheme().space.lg;
}

/**
 * "Step 2 of 4" under the native large title: a native progress bar with the
 * words. `trailing` is the margin at its end, where a page keeps a gutter (the
 * chooser's A–Z index on Android); the screen margin by default.
 */
export function StepHeading(props: r<{ step: FlowStep; trailing?: number }>) {
  const theme = useTheme();
  return (
    <StepProgress
      step={stepNumber(props.step)}
      total={STEP_COUNT}
      layout={{
        marginLeft: theme.space.lg,
        marginRight: props.trailing ?? theme.space.lg,
        marginTop: theme.space.md,
        marginBottom: theme.space.lg,
      }}
    />
  );
}

/**
 * The same line inside a native form. iOS: its first section, a progress row.
 * Android: the bar and "Step 2 of 4" on the page, as on Choose Chats, not a
 * card of its own (M3 Expressive puts a flow's progress under the top app bar).
 */
export function StepProgressSection(props: r<{ step: FlowStep }>) {
  const theme = useTheme();
  if (theme.platform === "android")
    return (
      <FormPlain>
        <StepProgress
          step={stepNumber(props.step)}
          total={STEP_COUNT}
          layout={{ marginTop: theme.space.xs }}
        />
      </FormPlain>
    );
  return (
    <FormSection>
      <FormProgress
        title={stepLabel(props.step)}
        fraction={stepNumber(props.step) / STEP_COUNT}
      />
    </FormSection>
  );
}
