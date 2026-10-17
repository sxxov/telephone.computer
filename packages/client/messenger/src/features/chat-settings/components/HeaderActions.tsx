import {
  Column,
  FilledTonalIconButton,
  Icon as ComposeIcon,
  Row,
  Text as ComposeText,
} from "@expo/ui/jetpack-compose";
import {
  fillMaxWidth,
  padding,
  semantics,
  width as composeWidth,
} from "@expo/ui/jetpack-compose/modifiers";
import {
  Button,
  GlassEffectContainer,
  HStack,
  Image,
  Spacer,
  Text,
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
  listRowBackground,
  listRowInsets,
  listRowSeparator,
  multilineTextAlignment,
} from "@expo/ui/swift-ui/modifiers";
import { ICONS, type IconName } from "../../../ui/icons";
import { androidColor } from "../../../ui/components/nativeModifiers";
import { useNativeSymbol } from "../../../ui/symbols";
import { useTheme } from "../../../ui/theme/useTheme";

/** The round button, the glyph in it, and the width of the tile, label included. */
const DIAMETER = 56;
const GLYPH = 24;
const WIDTH = 80;

type Action = {
  /** The name under the button; it is also what is spoken unless `accessibilityLabel` says more. */
  label: string;
  accessibilityLabel?: string;
  icon: IconName;
  onPress: () => void;
  disabled?: boolean;
};

export type HeaderActionsProps = {
  onSearch: () => void;
  /** The source app, in words ("WhatsApp"), and opening it. */
  openApp: {
    appName: string;
    busy: boolean;
    onOpen: () => void;
  };
  /** What the last Open in app said, such as that the app is not installed. */
  status: string | null;
};

/**
 * One action on iOS: a plain SwiftUI button holding a glass circle with the
 * symbol and the label under it. Plain, so that each button in the row takes
 * its own tap and not the whole list row's; only the circle is glass, and the
 * glass answers a touch.
 */
function IosAction(props: r<Action>) {
  const { tokens, space } = useTheme();
  const off = props.disabled === true;
  return (
    <Button
      onPress={props.onPress}
      modifiers={[
        buttonStyle("plain"),
        disabledModifier(off),
        accessibilityLabel(props.accessibilityLabel ?? props.label),
      ]}
    >
      <VStack spacing={space.sm - 2} modifiers={[frame({ width: WIDTH })]}>
        <Image
          systemName={ICONS[props.icon].ios}
          modifiers={[
            font({ size: GLYPH, weight: "semibold" }),
            foregroundStyle(off ? tokens.subtle : tokens.foreground),
            frame({ width: DIAMETER, height: DIAMETER }),
            glassEffect({
              glass: { variant: "regular", interactive: !off },
              shape: "circle",
            }),
          ]}
        />
        <Text
          modifiers={[
            font({ textStyle: "footnote", weight: "semibold" }),
            foregroundStyle(
              off ? tokens.disabledForeground : tokens.foreground,
            ),
            multilineTextAlignment("center"),
          ]}
        >
          {props.label}
        </Text>
      </VStack>
    </Button>
  );
}

/**
 * One action on Android: Material's tonal icon button, which grows its own
 * touch target to 48 dp, with its label under it.
 */
function AndroidAction(props: r<Action>) {
  const { tokens, space } = useTheme();
  const off = props.disabled === true;
  const symbol = useNativeSymbol(
    props.icon,
    GLYPH,
    off ? "subtle" : "foreground",
  );
  return (
    <Column
      horizontalAlignment="center"
      verticalArrangement={{ spacedBy: space.xs }}
      modifiers={[composeWidth(WIDTH)]}
    >
      <FilledTonalIconButton
        onClick={props.onPress}
        enabled={!off}
        colors={{
          containerColor: tokens.secondary,
          contentColor: tokens.foreground,
          disabledContainerColor: tokens.disabled,
          disabledContentColor: tokens.subtle,
        }}
        modifiers={[
          semantics({
            contentDescription: props.accessibilityLabel ?? props.label,
          }),
        ]}
      >
        {symbol.android === null ? null : (
          <ComposeIcon source={symbol.android} size={GLYPH} />
        )}
      </FilledTonalIconButton>
      <ComposeText
        color={androidColor(
          off ? tokens.disabledForeground : tokens.foreground,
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
  );
}

/** The actions in the order the screen shows them: Search this chat, then Open in app. */
function actionsOf(props: r<HeaderActionsProps>): readonly Action[] {
  return [
    { label: "Search", icon: "search", onPress: props.onSearch },
    {
      label: "Open in app",
      accessibilityLabel: `Open ${props.openApp.appName}`,
      icon: "openInApp",
      disabled: props.openApp.busy,
      onPress: props.openApp.onOpen,
    },
  ];
}

/**
 * The actions under the header, drawn natively in the form (not hosted React
 * Native): on iOS a row of two SwiftUI buttons with no card behind it, on
 * Android a Compose row of two tonal icon buttons. They are Search this chat,
 * and Open in app, which opens the source app on its own screen (every source
 * has a launch scheme, none a documented link into a chat). Mute is not here
 * yet: the read model keeps no mute state per chat (card M13). A failure is
 * said in the line under the buttons, and to a screen reader by the screen
 * (`useAnnounce`).
 */
export function HeaderActions(props: r<HeaderActionsProps>) {
  const { platform, space, tokens } = useTheme();
  const actions = actionsOf(props);
  if (platform === "android")
    return (
      <Column
        horizontalAlignment="center"
        verticalArrangement={{ spacedBy: space.md }}
        modifiers={[
          fillMaxWidth(),
          padding(space.lg, space.xl, space.lg, space.lg),
        ]}
      >
        <Row horizontalArrangement={{ spacedBy: space.lg }}>
          {actions.map((action: r<Action>) => (
            <AndroidAction key={action.label} {...action} />
          ))}
        </Row>
        {props.status !== null && (
          <ComposeText
            color={androidColor(tokens.mutedForeground)}
            style={{ typography: "bodySmall", textAlign: "center" }}
          >
            {props.status}
          </ComposeText>
        )}
      </Column>
    );
  return (
    <VStack
      spacing={space.md}
      modifiers={[
        listRowBackground("clear"),
        listRowSeparator("hidden"),
        listRowInsets({
          top: space.xl,
          leading: space.lg,
          bottom: space.lg,
          trailing: space.lg,
        }),
      ]}
    >
      {/* The circles are neighbours, so they share one glass container; they sit too far apart to blend. */}
      <GlassEffectContainer spacing={space.sm}>
        <HStack spacing={space.lg}>
          <Spacer />
          {actions.map((action: r<Action>) => (
            <IosAction key={action.label} {...action} />
          ))}
          <Spacer />
        </HStack>
      </GlassEffectContainer>
      {props.status !== null && (
        <Text
          modifiers={[
            font({ textStyle: "footnote" }),
            foregroundStyle(tokens.mutedForeground),
            multilineTextAlignment("center"),
          ]}
        >
          {props.status}
        </Text>
      )}
    </VStack>
  );
}
