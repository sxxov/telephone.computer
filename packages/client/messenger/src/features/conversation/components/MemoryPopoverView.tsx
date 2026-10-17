import {
  Column,
  DropdownMenu,
  DropdownMenuItem,
  Host as ComposeHost,
  RNHostView as ComposeRNHostView,
  Text as ComposeText,
} from "@expo/ui/jetpack-compose";
import { Button, Popover, RNHostView, Text, VStack } from "@expo/ui/swift-ui";
import {
  font,
  foregroundStyle,
  frame,
  lineLimit,
  padding,
} from "@expo/ui/swift-ui/modifiers";
import type { ReactElement } from "react";
import { NativeHost } from "../../../ui/components/NativeHost";
import { androidColor } from "../../../ui/components/nativeModifiers";
import { ICONS } from "../../../ui/icons";
import { useTheme } from "../../../ui/theme/useTheme";
import { ownerChip, type MemoryEntry } from "../memory-marks";

export type MemoryPopoverViewProps = {
  /** The sparkle the popover points at: it opens the popover when pressed. */
  sparkle: ReactElement;
  /** The first memories of the message, in the order the API lists them. */
  entries: readonly MemoryEntry[];
  /** How many memories cite the message: more than the entries add "View all". */
  count: number;
  open: boolean;
  /** The system closed the popover (a tap outside it, the back gesture), or the sparkle asked to open it. */
  onOpenChange: (open: boolean) => void;
  /** Opens one memory's sources. */
  onOpenMemory: (id: string) => void;
  /** Opens this chat's memories in Search. */
  onViewAll: () => void;
};

/** The row that opens every memory of the message. */
const VIEW_ALL = "View all message memories…";
/** The popover's width on iOS, in points, and how many lines of a memory it shows. */
const IOS_WIDTH = 280;
const LINES = 4;

/** One memory in the iOS popover: its words, and under them whose it is. Tapping it opens its sources. */
function IosMemory(
  props: r<{ entry: MemoryEntry; onOpen: (id: string) => void }>,
) {
  const { tokens } = useTheme();
  return (
    <Button onPress={() => props.onOpen(props.entry.id)}>
      <VStack alignment="leading" spacing={2}>
        <Text
          modifiers={[
            font({ textStyle: "body" }),
            foregroundStyle(tokens.foreground),
            lineLimit(LINES),
          ]}
        >
          {props.entry.text}
        </Text>
        <Text
          modifiers={[
            font({ textStyle: "caption" }),
            foregroundStyle(tokens.mutedForeground),
          ]}
        >
          {ownerChip(props.entry).label}
        </Text>
      </VStack>
    </Button>
  );
}

/**
 * What the sparkle opens on iOS: the system's popover, with its arrow, on the
 * sparkle. It lists the message's first memories, each with its owner, and
 * "View all message memories…" when there are more; a tap opens the memory's
 * sources.
 */
function IosPopover(props: r<MemoryPopoverViewProps>) {
  return (
    <NativeHost matchContents>
      <Popover
        isPresented={props.open}
        onIsPresentedChange={props.onOpenChange}
      >
        <Popover.Trigger>
          <RNHostView matchContents>{props.sparkle}</RNHostView>
        </Popover.Trigger>
        <Popover.Content>
          <VStack
            alignment="leading"
            spacing={12}
            modifiers={[padding({ all: 16 }), frame({ width: IOS_WIDTH })]}
          >
            {props.entries.map((entry: r<MemoryEntry>) => (
              <IosMemory
                key={entry.id}
                entry={entry}
                onOpen={props.onOpenMemory}
              />
            ))}
            {props.count > props.entries.length && (
              <Button
                label={VIEW_ALL}
                systemImage={ICONS.forward.ios}
                onPress={props.onViewAll}
              />
            )}
          </VStack>
        </Popover.Content>
      </Popover>
    </NativeHost>
  );
}

/** What the sparkle opens on Android: a Material menu dropped from it, with a two-line item for each memory. */
function AndroidMenu(props: r<MemoryPopoverViewProps>) {
  const theme = useTheme();
  const { tokens } = theme;
  return (
    <ComposeHost
      colorScheme={theme.scheme}
      seedColor={theme.seed}
      matchContents
    >
      <DropdownMenu
        expanded={props.open}
        onDismissRequest={() => props.onOpenChange(false)}
        color={androidColor(tokens.popover)}
      >
        <DropdownMenu.Trigger>
          <ComposeRNHostView matchContents>{props.sparkle}</ComposeRNHostView>
        </DropdownMenu.Trigger>
        <DropdownMenu.Items>
          {props.entries.map((entry: r<MemoryEntry>) => (
            <DropdownMenuItem
              key={entry.id}
              onClick={() => props.onOpenMemory(entry.id)}
            >
              <DropdownMenuItem.Text>
                <Column>
                  <ComposeText
                    maxLines={LINES}
                    overflow="ellipsis"
                    color={androidColor(tokens.foreground)}
                  >
                    {entry.text}
                  </ComposeText>
                  <ComposeText
                    color={androidColor(tokens.mutedForeground)}
                    style={{ typography: "labelMedium" }}
                  >
                    {ownerChip(entry).label}
                  </ComposeText>
                </Column>
              </DropdownMenuItem.Text>
            </DropdownMenuItem>
          ))}
          {props.count > props.entries.length && (
            <DropdownMenuItem onClick={props.onViewAll}>
              <DropdownMenuItem.Text>
                <ComposeText color={androidColor(tokens.primary)}>
                  {VIEW_ALL}
                </ComposeText>
              </DropdownMenuItem.Text>
            </DropdownMenuItem>
          )}
        </DropdownMenu.Items>
      </DropdownMenu>
    </ComposeHost>
  );
}

/**
 * The memory popover (C128, C132): the system popover on iOS and a Material
 * dropdown menu on Android, both attached to the sparkle they open from.
 */
export function MemoryPopoverView(props: r<MemoryPopoverViewProps>) {
  const theme = useTheme();
  return theme.platform === "ios" ? (
    <IosPopover {...props} />
  ) : (
    <AndroidMenu {...props} />
  );
}
