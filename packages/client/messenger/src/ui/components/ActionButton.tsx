import {
  Box,
  Column,
  Icon as ComposeIcon,
  Text as ComposeText,
} from "@expo/ui/jetpack-compose";
import {
  background,
  clickable,
  clip,
  semantics,
  Shapes,
  size as composeSize,
  width as composeWidth,
} from "@expo/ui/jetpack-compose/modifiers";
import {
  Button as SwiftButton,
  Image,
  Text as SwiftText,
  VStack,
} from "@expo/ui/swift-ui";
import {
  accessibilityLabel,
  buttonStyle,
  disabled as disabledModifier,
  font,
  foregroundStyle,
  frame,
  glassEffect,
  multilineTextAlignment,
} from "@expo/ui/swift-ui/modifiers";
import type { ReactNode } from "react";
import { Pressable, View } from "react-native";
import type { IconName } from "../icons";
import { useNativeSymbol } from "../symbols";
import { useTheme } from "../theme/useTheme";
import { GlassSurface } from "./GlassSurface";
import type { Layout } from "./layout";
import { androidColor } from "./nativeModifiers";
import { NativeHost } from "./NativeHost";
import { pressFeedback } from "./press";
import { Text } from "./Text";

/** The round button, the glyph in it, and the width of the tile, label included. */
const DIAMETER = 56;
const GLYPH = 24;
const WIDTH = 80;

export type ActionButtonProps = {
  /** The name under the button; it is also what is spoken unless `accessibilityLabel` says more. */
  label: string;
  accessibilityLabel?: string;
  onPress: () => void;
  icon?: IconName;
  /** Content in place of the glyph. */
  children?: ReactNode;
  disabled?: boolean;
  layout?: Layout | undefined;
};

function IosAction(props: r<ActionButtonProps>) {
  const theme = useTheme();
  const disabled = props.disabled === true;
  const symbol = useNativeSymbol(
    props.icon ?? "more",
    GLYPH,
    disabled ? "labelTertiary" : "label",
  );
  const ink = disabled ? theme.tokens.subtle : theme.tokens.foreground;
  return (
    <NativeHost
      layout={props.layout}
      size={{ width: WIDTH }}
      matchContents={{ vertical: true }}
    >
      <SwiftButton
        onPress={props.onPress}
        modifiers={[
          // The tile is one plain button; only its circle is glass, and the glass answers touch.
          buttonStyle("plain"),
          disabledModifier(disabled),
          accessibilityLabel(props.accessibilityLabel ?? props.label),
        ]}
      >
        <VStack
          spacing={theme.space.sm - 2}
          modifiers={[frame({ width: WIDTH })]}
        >
          <Image
            systemName={symbol.ios}
            modifiers={[
              font({ size: GLYPH, weight: "semibold" }),
              foregroundStyle(ink),
              frame({ width: DIAMETER, height: DIAMETER }),
              glassEffect({
                glass: { variant: "regular", interactive: !disabled },
                shape: "circle",
              }),
            ]}
          />
          <SwiftText
            modifiers={[
              font({ textStyle: "footnote", weight: "semibold" }),
              foregroundStyle(
                disabled
                  ? theme.tokens.disabledForeground
                  : theme.tokens.foreground,
              ),
              multilineTextAlignment("center"),
            ]}
          >
            {props.label}
          </SwiftText>
        </VStack>
      </SwiftButton>
    </NativeHost>
  );
}

function AndroidAction(props: r<ActionButtonProps>) {
  const theme = useTheme();
  const { tokens } = theme;
  const disabled = props.disabled === true;
  const symbol = useNativeSymbol(
    props.icon ?? "more",
    GLYPH,
    disabled ? "labelTertiary" : "label",
  );
  return (
    <NativeHost
      layout={props.layout}
      size={{ width: WIDTH }}
      matchContents={{ vertical: true }}
    >
      <Column
        horizontalAlignment="center"
        verticalArrangement={{ spacedBy: theme.space.sm - 2 }}
        modifiers={[
          composeWidth(WIDTH),
          semantics({
            contentDescription: props.accessibilityLabel ?? props.label,
          }),
          ...(disabled ? [] : [clickable(props.onPress)]),
        ]}
      >
        <Box
          contentAlignment="center"
          modifiers={[
            composeSize(DIAMETER, DIAMETER),
            clip(Shapes.Circle),
            background(tokens.secondary),
          ]}
        >
          {symbol.android === null ? null : (
            <ComposeIcon
              source={symbol.android}
              size={GLYPH}
              tint={disabled ? tokens.subtle : tokens.foreground}
            />
          )}
        </Box>
        <ComposeText
          color={androidColor(
            disabled ? tokens.disabledForeground : tokens.foreground,
          )}
          style={{
            typography: "labelMedium",
            fontWeight: "600",
            textAlign: "center",
          }}
        >
          {props.label}
        </ComposeText>
      </Column>
    </NativeHost>
  );
}

/**
 * An action with content of its own in the circle. A native button cannot hold
 * a React Native view, so this tile is drawn here: a glass circle on iOS, a
 * tonal one on Android, and the whole tile takes the touch.
 */
function ContentAction(props: r<ActionButtonProps>) {
  const theme = useTheme();
  const disabled = props.disabled === true;
  const face = (
    <View
      style={{
        width: DIAMETER,
        height: DIAMETER,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      {props.children}
    </View>
  );
  return (
    <View style={props.layout}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={props.accessibilityLabel ?? props.label}
        accessibilityState={{ disabled }}
        disabled={disabled}
        onPress={props.onPress}
        {...pressFeedback(theme, {
          width: WIDTH,
          alignItems: "center",
          gap: theme.space.sm - 2,
        })}
      >
        {theme.platform === "ios" ? (
          <GlassSurface radius={DIAMETER / 2} interactive>
            {face}
          </GlassSurface>
        ) : (
          <View
            style={{
              borderRadius: DIAMETER / 2,
              backgroundColor: theme.tokens.secondary,
            }}
          >
            {face}
          </View>
        )}
        <Text
          role="caption"
          strong
          color={disabled ? "disabledLabel" : "label"}
          center
        >
          {props.label}
        </Text>
      </Pressable>
    </View>
  );
}

/**
 * A round action with its name under it, for a row of a few actions such as
 * the chat settings' Search and Open in app. On iOS the tile is one plain
 * system button whose circle is glass; on Android it is a tonal circle in a
 * clickable column. The whole tile takes the touch on both.
 */
export function ActionButton(props: r<ActionButtonProps>) {
  const theme = useTheme();
  if (props.children !== undefined && props.children !== null)
    return <ContentAction {...props} />;
  return theme.platform === "ios" ? (
    <IosAction {...props} />
  ) : (
    <AndroidAction {...props} />
  );
}
