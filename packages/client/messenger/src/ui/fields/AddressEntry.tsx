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
  font,
  foregroundStyle,
} from "@expo/ui/swift-ui/modifiers";
import { androidColor } from "../primitives/nativeModifiers";
import { ICONS } from "../icons";
import { useGlyphBox } from "../primitives/iconSize";
import { standaloneFont, useNativeSymbol } from "../symbols";
import { nativeFont } from "../theme/typeStyles";
import { useTheme } from "../theme/useTheme";
import { FIELD_WORDS } from "./copy";

/** An address already added: its key and the words drawn for it. */
export type AddressEntry = { key: string; label: string };

type EntryProps = { entry: AddressEntry; onRemove: (key: string) => void };

/** iOS: a row of the form, the address and the system's clear glyph at its end, which removes it. */
function IosEntry(props: r<EntryProps>) {
  const theme = useTheme();
  const glyph = useGlyphBox("iconButtonSmall");
  const { entry } = props;
  return (
    <HStack spacing={theme.spacing[3]}>
      <Text modifiers={[font(nativeFont("body", "ios"))]}>{entry.label}</Text>
      <Spacer />
      <Button
        onPress={() => props.onRemove(entry.key)}
        modifiers={[
          buttonStyle("plain"),
          accessibilityLabel(FIELD_WORDS.remove(entry.label)),
        ]}
      >
        <Image
          systemName={ICONS.clear.ios}
          modifiers={[
            standaloneFont(glyph),
            foregroundStyle(theme.color.text.tertiary),
          ]}
        />
      </Button>
    </HStack>
  );
}

/** Android: Material's one-line list item, the address in bodyLarge and the remove icon button at its end. */
function AndroidEntry(props: r<EntryProps>) {
  const theme = useTheme();
  const { entry } = props;
  const symbol = useNativeSymbol("close", "iconButton", "secondary");
  return (
    <ListItem colors={{ containerColor: "transparent" }}>
      <ListItem.HeadlineContent>
        <ComposeText
          color={androidColor(theme.color.text.primary)}
          maxLines={1}
          overflow="ellipsis"
          style={nativeFont("body", "android")}
        >
          {entry.label}
        </ComposeText>
      </ListItem.HeadlineContent>
      <ListItem.TrailingContent>
        <IconButton
          onClick={() => props.onRemove(entry.key)}
          modifiers={[
            semantics({ contentDescription: FIELD_WORDS.remove(entry.label) }),
          ]}
        >
          {symbol.android === null ? null : (
            <ComposeIcon source={symbol.android} size={symbol.size} />
          )}
        </IconButton>
      </ListItem.TrailingContent>
    </ListItem>
  );
}

/** One added address with its remove button, a row of the field's form group. */
export function AddressEntryRow(props: r<EntryProps>) {
  return useTheme().platform === "ios" ? (
    <IosEntry {...props} />
  ) : (
    <AndroidEntry {...props} />
  );
}
