import {
  Column,
  ListItem,
  ModalBottomSheet,
  Text as ComposeText,
} from "@expo/ui/jetpack-compose";
import {
  background,
  clickable,
  clip,
  padding as composePadding,
  Shapes,
} from "@expo/ui/jetpack-compose/modifiers";
import {
  BottomSheet,
  Button,
  Form,
  Group,
  NavigationStack,
  Section,
  Text,
  Toolbar,
  ToolbarItem,
  VStack,
} from "@expo/ui/swift-ui";
import {
  font,
  foregroundStyle,
  frame,
  lineLimit,
  multilineTextAlignment,
  navigationBarTitleDisplayMode,
  navigationTitle,
  presentationDetents,
  presentationDragIndicator,
} from "@expo/ui/swift-ui/modifiers";
import { NativeHost } from "../../../ui/components/NativeHost";
import { androidColor } from "../../../ui/components/nativeModifiers";
import { ICONS } from "../../../ui/icons";
import { LIST, segmentCorners } from "../../../ui/theme/expressive";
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

/** iOS: one memory as a row of the sheet's list: its words, then whose it is, in the secondary label colour. */
function IosMemoryRow(
  props: r<{ entry: MemoryEntry; onOpen: (id: string) => void }>,
) {
  const { tokens } = useTheme();
  const { entry } = props;
  return (
    <Button onPress={() => props.onOpen(entry.id)}>
      <VStack
        alignment="leading"
        spacing={4}
        modifiers={[frame({ maxWidth: Infinity, alignment: "leading" })]}
      >
        <Text
          modifiers={[
            font({ textStyle: "body" }),
            foregroundStyle(tokens.foreground),
            multilineTextAlignment("leading"),
            lineLimit(LINES),
          ]}
        >
          {entry.text}
        </Text>
        <Text
          modifiers={[
            font({ textStyle: "subheadline" }),
            foregroundStyle(tokens.mutedForeground),
          ]}
        >
          {ownerChip(entry).label}
        </Text>
      </VStack>
    </Button>
  );
}

/**
 * iOS: the standard system sheet (DR-15, `7e960bc3`): at half the screen (it
 * can be pulled to full), with its grabber, the system Close button at the
 * leading side and the title centred in the sheet's own bar, over the
 * memories as an inset grouped list. Each memory is a row that opens its
 * sources, its words leading-aligned.
 */
function IosSheet(props: r<MemoriesSheetViewProps>) {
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
          <NavigationStack>
            <Toolbar
              modifiers={[
                navigationTitle(TITLE),
                navigationBarTitleDisplayMode("inline"),
              ]}
            >
              <Form>
                <Section>
                  {entries.map((entry: r<MemoryEntry>) => (
                    <IosMemoryRow
                      key={entry.id}
                      entry={entry}
                      onOpen={props.onOpenMemory}
                    />
                  ))}
                  {props.count > entries.length && (
                    <Button
                      label={VIEW_ALL}
                      systemImage={ICONS.forward.ios}
                      onPress={props.onViewAll}
                    />
                  )}
                </Section>
              </Form>
              <Toolbar.Content>
                <ToolbarItem placement="topBarLeading">
                  <Button role="close" onPress={props.onClose} />
                </ToolbarItem>
              </Toolbar.Content>
            </Toolbar>
          </NavigationStack>
        </Group>
      </BottomSheet>
    </NativeHost>
  );
}

/** The corners of the segment at `index` of `count`, as Compose's shape takes them (M3's segmented list). */
function composeCorners(index: number, count: number) {
  const corners = segmentCorners({ index, count });
  return {
    topStart: corners.borderTopLeftRadius,
    topEnd: corners.borderTopRightRadius,
    bottomStart: corners.borderBottomLeftRadius,
    bottomEnd: corners.borderBottomRightRadius,
  };
}

/**
 * Android: Material 3's modal bottom sheet with its drag handle, the title in
 * titleLarge, then the memories as one M3 Expressive segmented list group
 * inside the 16 dp margins (ui.md 1.10): surfaceContainer segments 2 dp apart
 * on the sheet's surfaceContainerLow, large outside and extra small between,
 * with "View all message memories…" as the group's last segment.
 */
function AndroidSheet(props: r<MemoriesSheetViewProps>) {
  const theme = useTheme();
  const { tokens } = theme;
  if (props.entries === null) return null;
  const { entries } = props;
  const more = props.count > entries.length;
  const count = entries.length + (more ? 1 : 0);
  const colors = {
    containerColor: "transparent",
    contentColor: androidColor(tokens.foreground),
    supportingContentColor: androidColor(tokens.mutedForeground),
  };
  const segment = (index: number, onPress: () => void) => [
    clip(Shapes.RoundedCorner(composeCorners(index, count))),
    background(tokens.card),
    clickable(onPress),
  ];
  return (
    <NativeHost matchContents>
      <ModalBottomSheet
        onDismissRequest={props.onClose}
        containerColor={androidColor(tokens.popover)}
      >
        <Column
          verticalArrangement={{ spacedBy: LIST.gap }}
          modifiers={[
            composePadding(theme.space.lg, 0, theme.space.lg, theme.space.xxl),
          ]}
        >
          <ComposeText
            style={{ typography: "titleLarge" }}
            modifiers={[composePadding(0, 0, 0, theme.space.lg - LIST.gap)]}
          >
            {TITLE}
          </ComposeText>
          {entries.map((entry: r<MemoryEntry>, index: number) => (
            <ListItem
              key={entry.id}
              colors={colors}
              modifiers={segment(index, () => props.onOpenMemory(entry.id))}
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
          {more && (
            <ListItem
              colors={colors}
              modifiers={segment(entries.length, props.onViewAll)}
            >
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
