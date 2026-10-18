import {
  Column,
  ListItem,
  ModalBottomSheet,
  Text as ComposeText,
} from "@expo/ui/jetpack-compose";
import { clickable } from "@expo/ui/jetpack-compose/modifiers";
import { BottomSheet, Button, Group, Text, VStack } from "@expo/ui/swift-ui";
import {
  font,
  foregroundStyle,
  frame,
  lineLimit,
  padding,
  presentationDetents,
  presentationDragIndicator,
} from "@expo/ui/swift-ui/modifiers";
import { NativeHost } from "../../../ui/components/NativeHost";
import { androidColor } from "../../../ui/components/nativeModifiers";
import { ICONS } from "../../../ui/icons";
import { useTheme } from "../../../ui/theme/useTheme";
import { ownerChip, type MemoryEntry } from "../memory-marks";

/** The sheet's title, and the row that opens every memory of the message. */
const TITLE = "Memories";
const VIEW_ALL = "View all message memories…";
/** How many lines of a memory a row shows. */
const LINES = 3;

export type MemoriesSheetViewProps = {
  /** The message's first memories, in the order the API lists them; the sheet is closed while null. */
  entries: readonly MemoryEntry[] | null;
  /** How many memories cite the message: more than the entries add "View all". */
  count: number;
  /** The system closed the sheet: a drag down, a tap outside it, Back. */
  onClose: () => void;
  onOpenMemory: (id: string) => void;
  onViewAll: () => void;
};

/** iOS: the system sheet at half the screen (it can be pulled to full), with its drag indicator, listing the memories. */
function IosSheet(props: r<MemoriesSheetViewProps>) {
  const { tokens } = useTheme();
  const entries = props.entries ?? [];
  return (
    <NativeHost matchContents>
      <BottomSheet
        isPresented={props.entries !== null}
        onIsPresentedChange={(presented: boolean) => {
          if (!presented) props.onClose();
        }}
      >
        <Group
          modifiers={[
            presentationDetents(["medium", "large"]),
            presentationDragIndicator("visible"),
          ]}
        >
          <VStack
            alignment="leading"
            spacing={16}
            modifiers={[padding({ all: 20 }), frame({ maxWidth: Infinity })]}
          >
            <Text
              modifiers={[font({ textStyle: "title2", weight: "semibold" })]}
            >
              {TITLE}
            </Text>
            {entries.map((entry: r<MemoryEntry>) => (
              <Button
                key={entry.id}
                onPress={() => props.onOpenMemory(entry.id)}
              >
                <VStack alignment="leading" spacing={2}>
                  <Text
                    modifiers={[
                      font({ textStyle: "body" }),
                      foregroundStyle(tokens.foreground),
                      lineLimit(LINES),
                    ]}
                  >
                    {entry.text}
                  </Text>
                  <Text
                    modifiers={[
                      font({ textStyle: "footnote" }),
                      foregroundStyle(tokens.mutedForeground),
                    ]}
                  >
                    {ownerChip(entry).label}
                  </Text>
                </VStack>
              </Button>
            ))}
            {props.count > entries.length && (
              <Button
                label={VIEW_ALL}
                systemImage={ICONS.forward.ios}
                onPress={props.onViewAll}
              />
            )}
          </VStack>
        </Group>
      </BottomSheet>
    </NativeHost>
  );
}

/** Android: Material 3's modal bottom sheet, with its drag handle, listing the memories as list items. */
function AndroidSheet(props: r<MemoriesSheetViewProps>) {
  const { tokens } = useTheme();
  if (props.entries === null) return null;
  const { entries } = props;
  const colors = {
    containerColor: "transparent",
    contentColor: androidColor(tokens.foreground),
    supportingContentColor: androidColor(tokens.mutedForeground),
  };
  return (
    <NativeHost matchContents>
      <ModalBottomSheet
        onDismissRequest={props.onClose}
        containerColor={androidColor(tokens.popover)}
      >
        <Column>
          <ListItem colors={colors}>
            <ListItem.HeadlineContent>
              <ComposeText style={{ typography: "titleLarge" }}>
                {TITLE}
              </ComposeText>
            </ListItem.HeadlineContent>
          </ListItem>
          {entries.map((entry: r<MemoryEntry>) => (
            <ListItem
              key={entry.id}
              colors={colors}
              modifiers={[clickable(() => props.onOpenMemory(entry.id))]}
            >
              <ListItem.HeadlineContent>
                <ComposeText maxLines={LINES} overflow="ellipsis">
                  {entry.text}
                </ComposeText>
              </ListItem.HeadlineContent>
              <ListItem.SupportingContent>
                <ComposeText>{ownerChip(entry).label}</ComposeText>
              </ListItem.SupportingContent>
            </ListItem>
          ))}
          {props.count > entries.length && (
            <ListItem colors={colors} modifiers={[clickable(props.onViewAll)]}>
              <ListItem.HeadlineContent>
                <ComposeText color={androidColor(tokens.primary)}>
                  {VIEW_ALL}
                </ComposeText>
              </ListItem.HeadlineContent>
            </ListItem>
          )}
        </Column>
      </ModalBottomSheet>
    </NativeHost>
  );
}

/**
 * A message's memories in the platform's bottom sheet (C137, replacing the
 * popover): the system sheet with its drag indicator on iOS, Material 3's
 * modal bottom sheet with its drag handle on Android. Each memory, with whose
 * it is, opens its sources; "View all message memories…" follows when the
 * message has more.
 */
export function MemoriesSheetView(props: r<MemoriesSheetViewProps>) {
  return useTheme().platform === "ios" ? (
    <IosSheet {...props} />
  ) : (
    <AndroidSheet {...props} />
  );
}
