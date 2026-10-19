import {
  Button,
  HStack,
  Image,
  ProgressView,
  RNHostView,
  Spacer,
  SwipeActions,
  Text,
  VStack,
} from "@expo/ui/swift-ui";
import {
  accessibilityElement,
  accessibilityLabel,
  buttonBorderShape,
  buttonStyle,
  contentShape,
  disabled as disabledModifier,
  font,
  foregroundStyle,
  onAppear,
  progressViewStyle,
  shapes,
  tint,
  type ModifierConfig,
} from "@expo/ui/swift-ui/modifiers";
import type { ColorValue } from "react-native";
import { iosHitArea } from "../components/nativeModifiers";
import { ICONS } from "../icons";
import type { Theme } from "../theme/theme";
import { useTheme } from "../theme/useTheme";
import type { RowAction } from "./actions";
import { rowLabel, type FormRowProps, type RowButton } from "./rows";

/** The title's colour: the system label unless the row is an action, a loss or switched off. */
function titleColor(
  theme: r<Theme>,
  props: r<FormRowProps>,
): ColorValue | null {
  if (props.disabled === true) return theme.tokens.disabledForeground;
  if (props.tone === "destructive") return theme.tokens.destructive;
  return props.tone === "tint" ? theme.tokens.primary : null;
}

/**
 * The row's own button (Link, Revoke, Clear): the system's bordered capsule,
 * so it reads as a button and not as the row's value (the owner's "where's
 * the Link button", d87c8da6). It is neutral, in the accent with the system's
 * tinted fill, and red when it loses something; it keeps the 44 pt touch area
 * the capsule alone would not give.
 */
function EndButton(props: r<{ button: RowButton }>) {
  const { button } = props;
  const { size, tokens } = useTheme();
  const hit = size.hit;
  const destructive = button.destructive === true;
  return (
    <Button
      label={button.label}
      {...(destructive ? { role: "destructive" as const } : {})}
      onPress={button.onPress}
      modifiers={[
        buttonStyle("bordered"),
        buttonBorderShape("capsule"),
        ...(destructive ? [] : [tint(tokens.primary)]),
        disabledModifier(button.disabled === true),
        accessibilityLabel(button.accessibilityLabel ?? button.label),
        ...iosHitArea(hit, button.onPress, button.disabled !== true),
      ]}
    />
  );
}

/** The marks at the end of the row, after its value. */
function Trailing(props: r<FormRowProps>) {
  const { tokens } = useTheme();
  return (
    <>
      {props.value !== undefined && (
        <Text modifiers={[foregroundStyle(tokens.mutedForeground)]}>
          {props.value}
        </Text>
      )}
      {props.busy === true && (
        <ProgressView modifiers={[progressViewStyle("circular")]} />
      )}
      {props.selected === true && (
        <Image
          systemName={ICONS.check.ios}
          color={tokens.primary}
          modifiers={[font({ weight: "semibold" })]}
        />
      )}
      {props.chevron === true && (
        <Image
          systemName={ICONS.forward.ios}
          color={tokens.mutedForeground}
          size={14}
          modifiers={[font({ weight: "semibold" })]}
        />
      )}
      {props.button !== undefined && <EndButton button={props.button} />}
    </>
  );
}

/** The row's content: the leading view, the title over its subtitle, then the trailing marks. */
function Content(props: r<FormRowProps>) {
  const theme = useTheme();
  const color = titleColor(theme, props);
  return (
    <HStack spacing={12} modifiers={[contentShape(shapes.rectangle())]}>
      {props.leading !== undefined && (
        <RNHostView matchContents>{props.leading}</RNHostView>
      )}
      <VStack alignment="leading" spacing={2}>
        <Text
          modifiers={[
            font({ textStyle: "body" }),
            ...(color === null ? [] : [foregroundStyle(color)]),
          ]}
        >
          {props.title}
        </Text>
        {props.subtitle !== undefined && (
          <Text
            modifiers={[
              font({ textStyle: "footnote" }),
              foregroundStyle(theme.tokens.mutedForeground),
            ]}
          >
            {props.subtitle}
          </Text>
        )}
      </VStack>
      <Spacer />
      <Trailing {...props} />
    </HStack>
  );
}

/** The swipe buttons, from the trailing edge: a destructive action is the one a full swipe runs. */
function swipeButtons(actions: readonly r<RowAction>[]) {
  const ordered = [
    ...actions.filter((action: r<RowAction>) => action.destructive === true),
    ...actions.filter((action: r<RowAction>) => action.destructive !== true),
  ];
  return ordered.map((action: r<RowAction>) => (
    <Button
      key={action.label}
      label={action.label}
      {...(action.destructive === true ? { role: "destructive" as const } : {})}
      onPress={action.onPress}
    />
  ));
}

/** A row on iOS: a plain SwiftUI button over the content, with swipe actions when it has them. */
export function IosRow(props: r<FormRowProps>) {
  const label = rowLabel(props);
  const appear: ModifierConfig[] =
    props.onAppear === undefined ? [] : [onAppear(props.onAppear)];
  const row =
    props.onPress === undefined ? (
      <HStack
        modifiers={
          // A button inside the row is its own element, so the row is not combined into one.
          props.button === undefined
            ? [
                accessibilityElement("combine"),
                accessibilityLabel(label),
                ...appear,
              ]
            : appear
        }
      >
        <Content {...props} />
      </HStack>
    ) : (
      <Button
        onPress={props.onPress}
        modifiers={[
          buttonStyle("plain"),
          disabledModifier(props.disabled === true),
          accessibilityLabel(label),
          ...appear,
        ]}
      >
        <Content {...props} />
      </Button>
    );
  if (props.swipe === undefined || props.swipe.length === 0) return row;
  return (
    <SwipeActions>
      {row}
      <SwipeActions.Actions edge="trailing">
        {swipeButtons(props.swipe)}
      </SwipeActions.Actions>
    </SwipeActions>
  );
}
