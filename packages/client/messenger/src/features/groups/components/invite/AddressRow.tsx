import {
  Icon as ComposeIcon,
  IconButton,
  ListItem,
  Text as ComposeText,
} from "@expo/ui/jetpack-compose";
import { semantics } from "@expo/ui/jetpack-compose/modifiers";
import { Button, HStack, Image, Spacer, Text } from "@expo/ui/swift-ui";
import {
  accessibilityLabel,
  buttonStyle,
  disabled as disabledModifier,
  font,
  foregroundStyle,
} from "@expo/ui/swift-ui/modifiers";
import { androidColor } from "../../../../ui/components/nativeModifiers";
import { useNativeSymbol } from "../../../../ui/symbols";
import { useTheme } from "../../../../ui/theme/useTheme";

export type AddressRowProps = {
  email: string;
  onRemove: () => void;
  /** The removal is being sent (an invite on a Space being taken back). */
  busy: boolean;
};

const GLYPH = 20;

function IosRow(props: r<AddressRowProps>) {
  const { tokens } = useTheme();
  return (
    <HStack spacing={12}>
      <Text>{props.email}</Text>
      <Spacer />
      <Button
        onPress={props.onRemove}
        modifiers={[
          buttonStyle("plain"),
          disabledModifier(props.busy),
          accessibilityLabel(`Remove ${props.email}`),
        ]}
      >
        <Image
          systemName="xmark.circle.fill"
          modifiers={[font({ size: GLYPH }), foregroundStyle(tokens.subtle)]}
        />
      </Button>
    </HStack>
  );
}

function AndroidRow(props: r<AddressRowProps>) {
  const { tokens } = useTheme();
  const symbol = useNativeSymbol("close", GLYPH, "mutedForeground");
  return (
    <ListItem colors={{ containerColor: "transparent" }}>
      <ListItem.HeadlineContent>
        <ComposeText
          color={androidColor(tokens.foreground)}
          maxLines={1}
          overflow="ellipsis"
          style={{ typography: "bodyLarge" }}
        >
          {props.email}
        </ComposeText>
      </ListItem.HeadlineContent>
      <ListItem.TrailingContent>
        <IconButton
          onClick={props.onRemove}
          enabled={!props.busy}
          modifiers={[
            semantics({ contentDescription: `Remove ${props.email}` }),
          ]}
        >
          {symbol.android === null ? null : (
            <ComposeIcon source={symbol.android} size={GLYPH} />
          )}
        </IconButton>
      </ListItem.TrailingContent>
    </ListItem>
  );
}

/**
 * One address on the invite page with its remove button (C137): "[a@a.com] [x]". A row of a native form, drawn
 * with the platform's own controls; a candidate for the kit (DR-08).
 */
export function AddressRow(props: r<AddressRowProps>) {
  return useTheme().platform === "ios" ? (
    <IosRow {...props} />
  ) : (
    <AndroidRow {...props} />
  );
}
