import {
  Icon as ComposeIcon,
  IconButton,
  ListItem,
  Text as ComposeText,
} from "@expo/ui/jetpack-compose";
import { semantics } from "@expo/ui/jetpack-compose/modifiers";
import { Button, HStack, Image, Spacer, Text, VStack } from "@expo/ui/swift-ui";
import {
  accessibilityLabel,
  background,
  buttonStyle,
  font,
  foregroundStyle,
  frame,
  padding,
  shapes,
} from "@expo/ui/swift-ui/modifiers";
import { Fragment } from "react";
import { StyleSheet } from "react-native";
import { useFormSurface } from "../lists/native/level";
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

/**
 * iOS: one address, its words on the field's text inset and the system's clear glyph at the field's trailing inset,
 * which removes it; as tall as a touch target, as the field is.
 */
function IosEntry(props: r<EntryProps>) {
  const theme = useTheme();
  const glyph = useGlyphBox("iconButtonSmall");
  const { entry } = props;
  return (
    <HStack
      spacing={theme.spacing[3]}
      modifiers={[
        padding({ horizontal: theme.spacing[4] }),
        frame({ minHeight: theme.size.hit }),
      ]}
    >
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

/**
 * iOS: the added addresses as one raised group under the field (K-3, T9, R-1): the field is a glass capsule, so the list
 * is its own card in the form's raised tone, at the page's corner radius, the entries' words on the capsule's text inset
 * with a hairline between them from that inset.
 */
function IosEntries(
  props: r<{
    entries: readonly AddressEntry[];
    onRemove: (key: string) => void;
  }>,
) {
  const theme = useTheme();
  const { raised } = useFormSurface();
  return (
    <VStack
      spacing={0}
      modifiers={[
        background(
          raised,
          shapes.roundedRectangle({
            cornerRadius: theme.radius.card,
            roundedCornerStyle: "continuous",
          }),
        ),
      ]}
    >
      {props.entries.map((entry: r<AddressEntry>, index: number) => (
        <Fragment key={entry.key}>
          {index === 0 ? null : (
            <HStack
              modifiers={[
                frame({ height: StyleSheet.hairlineWidth }),
                background(theme.color.line.separator),
                padding({ leading: theme.spacing[4] }),
              ]}
            >
              <Spacer />
            </HStack>
          )}
          <IosEntry entry={entry} onRemove={props.onRemove} />
        </Fragment>
      ))}
    </VStack>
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

/**
 * The addresses added to a field, joined to it (R3-53): on iOS one raised card under the field's capsule; on Android a
 * Material list item per address, each a segment of the field's group.
 */
export function AddressEntries(
  props: r<{
    entries: readonly AddressEntry[];
    onRemove: (key: string) => void;
  }>,
) {
  if (useTheme().platform === "android")
    return props.entries.map((entry: r<AddressEntry>) => (
      <AndroidEntry key={entry.key} entry={entry} onRemove={props.onRemove} />
    ));
  return props.entries.length === 0 ? null : <IosEntries {...props} />;
}
