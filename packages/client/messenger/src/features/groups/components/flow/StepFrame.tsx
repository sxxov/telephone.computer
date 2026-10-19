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
 * The bar's overflow menu of text items behind the platform's "more" symbol.
 * On iOS it is the toolbar's own menu element, returned for the toolbar to hold
 * directly: iOS reads a toolbar's items from its direct children, so a wrapped
 * menu was dropped and Restore purchase never showed (DR-09). On Android it is
 * the kit's M3 Expressive menu, not the router's square-cornered one (DR-13).
 */
function useOverflowMenu(items: readonly r<Control>[] | undefined) {
  const ios = useTheme().platform === "ios";
  const symbol = useNativeSymbol("kebab", BAR_SYMBOL_SIZE, "foreground");
  if (items === undefined) return null;
  if (!ios)
    return (
      <OverflowMenu
        inBar
        label="More options"
        items={items.map((item: r<Control>) => ({
          key: item.label,
          label: item.label,
        }))}
        onSelect={(key: string) =>
          items.find((item: r<Control>) => item.label === key)?.onPress()
        }
      />
    );
  const icon = symbol.ios;
  if (icon === null) return null;
  return (
    <Stack.Toolbar.Menu icon={icon} accessibilityLabel="More options">
      {items.map((item: r<Control>) => (
        <Stack.Toolbar.MenuAction key={item.label} onPress={item.onPress}>
          {item.label}
        </Stack.Toolbar.MenuAction>
      ))}
    </Stack.Toolbar.Menu>
  );
}

/**
 * The bar's trailing side: the text action, then the overflow menu, as the
 * toolbar's own children (iOS reads its items from them). iOS keeps a text
 * button and a symbol button apart, so they do not read as one control (ui.md
 * 6.4). Null with neither.
 */
function useTrailingBar(props: r<Pick<StepFrameProps, "trailing" | "menu">>) {
  const ios = useTheme().platform === "ios";
  const trailing = useBarTextButton({
    label: props.trailing?.label ?? "",
    onPress: props.trailing?.onPress ?? NOTHING,
  });
  const menu = useOverflowMenu(props.menu);
  const text = props.trailing !== undefined;
  if (!text && menu === null) return null;
  return (
    <Stack.Toolbar placement="right">
      {text && trailing}
      {ios && text && menu !== null && <Stack.Toolbar.Spacer width={8} />}
      {menu}
    </Stack.Toolbar>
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
  const bar = useTrailingBar(props);
  return (
    <View style={{ flex: 1, backgroundColor: theme.tokens[page] }}>
      {props.close !== undefined && <CloseButton {...props.close} />}
      {bar}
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
