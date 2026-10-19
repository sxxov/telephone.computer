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
import { Text, VStack } from "@expo/ui/swift-ui";
import {
  font,
  foregroundStyle,
  listRowBackground,
  listRowInsets,
  listRowSeparator,
  multilineTextAlignment,
} from "@expo/ui/swift-ui/modifiers";
import type { IconName } from "../../../ui/icons";
import { androidColor } from "../../../ui/components/nativeModifiers";
import { useNativeSymbol } from "../../../ui/symbols";
import { useListSurface } from "../../../ui/theme/surface";
import { useTheme } from "../../../ui/theme/useTheme";

/** The round button, the glyph in it, and the width of the tile, label included. */
const GLYPH = 24;
const WIDTH = 80;

export type Action = {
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
 * One action on Android: Material's tonal icon button, which grows its own
 * touch target to 48 dp, with its label under it. Its container is the
 * segments' fill, lighter than the grouped page it sits on.
 */
function AndroidAction(props: r<Action>) {
  const { tokens, space } = useTheme();
  // On the page, beside the list's segments and in their fill, so the button reads on the grouped page.
  const { segment } = useListSurface();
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
          containerColor: segment,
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
export function actionsOf(props: r<HeaderActionsProps>): readonly Action[] {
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
 * The actions under the header on Android, drawn natively in the form (not
 * hosted React Native): a Compose row of two tonal icon buttons, Search this
 * chat and Open in app, which opens the source app on its own screen (every
 * source has a launch scheme, none a documented link into a chat). On iOS the
 * two are bar buttons (`HeaderBar`), since content never uses glass (ui.md
 * 6.2), and only the line that says how Open in app went is here. Mute is not
 * here yet: the read model keeps no mute state per chat (card M13). A failure
 * is said in the line under the buttons, and to a screen reader by the screen
 * (`useAnnounce`).
 */
export function HeaderActions(props: r<HeaderActionsProps>) {
  const { platform, space, tokens } = useTheme();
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
          {actionsOf(props).map((action: r<Action>) => (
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
  if (props.status === null) return null;
  return (
    <VStack
      modifiers={[
        listRowBackground("clear"),
        listRowSeparator("hidden"),
        listRowInsets({
          top: space.sm,
          leading: space.lg,
          bottom: space.sm,
          trailing: space.lg,
        }),
      ]}
    >
      <Text
        modifiers={[
          font({ textStyle: "footnote" }),
          foregroundStyle(tokens.mutedForeground),
          multilineTextAlignment("center"),
        ]}
      >
        {props.status}
      </Text>
    </VStack>
  );
}
