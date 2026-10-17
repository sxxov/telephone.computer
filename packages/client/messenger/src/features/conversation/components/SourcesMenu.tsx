import {
  DropdownMenu,
  DropdownMenuItem,
  Icon as ComposeIcon,
  RNHostView as ComposeRNHostView,
  Text as ComposeText,
} from "@expo/ui/jetpack-compose";
import { Button, HStack, Image, Menu, Text } from "@expo/ui/swift-ui";
import {
  accessibilityLabel,
  background,
  contentShape,
  font,
  foregroundStyle,
  frame,
  padding,
  shapes,
} from "@expo/ui/swift-ui/modifiers";
import { useState } from "react";
import { ICON_SIZE } from "../../../ui/components/Icon";
import { androidColor } from "../../../ui/components/nativeModifiers";
import { NativeHost } from "../../../ui/components/NativeHost";
import { ICONS } from "../../../ui/icons";
import { useNativeSymbol } from "../../../ui/symbols";
import { useTheme } from "../../../ui/theme/useTheme";
import type { SuggestionSource } from "../../suggestions/requests";
import { SourcesChip } from "./SourcesChip";

export type SourcesMenuProps = {
  /** "From 3 memories". */
  caption: string;
  /** The memories of the suggestion that are known, the first few of them. */
  sources: readonly SuggestionSource[];
  /** Opens one memory's sources. */
  onOpen: (source: r<SuggestionSource>) => void;
};

/** The words of one memory in the menu: the model does not say which words, only which memory. */
function memoryLabel(index: number): string {
  return `Memory ${String(index + 1)}`;
}

/** The chip's glyph and caption inside the chip's capsule. */
const GLYPH = 12;

/**
 * iOS: the system's menu on the chip. Its label is the chip, drawn in SwiftUI
 * (the tint capsule with the Memory symbol), a full touch target high, and
 * the system highlights it while it is pressed.
 */
function IosMenu(props: r<SourcesMenuProps>) {
  const { tokens, size } = useTheme();
  return (
    <NativeHost layout={{ alignSelf: "flex-start" }} matchContents>
      <Menu
        label={
          <HStack
            modifiers={[
              frame({ minWidth: size.hit, minHeight: size.hit }),
              contentShape(shapes.rectangle()),
            ]}
          >
            <HStack
              spacing={4}
              modifiers={[
                padding({ horizontal: 10, vertical: 4 }),
                background(tokens.accent, shapes.capsule()),
              ]}
            >
              <Image
                systemName={ICONS.memory.ios}
                modifiers={[
                  font({ size: GLYPH, weight: "semibold" }),
                  foregroundStyle(tokens.primary),
                ]}
              />
              <Text
                modifiers={[
                  font({ textStyle: "footnote" }),
                  foregroundStyle(tokens.primary),
                ]}
              >
                {props.caption}
              </Text>
            </HStack>
          </HStack>
        }
        modifiers={[accessibilityLabel(`${props.caption}. Lists its memories`)]}
      >
        {props.sources.map((source: r<SuggestionSource>, index: number) => (
          <Button
            key={source.memoryId}
            label={memoryLabel(index)}
            systemImage={ICONS.memory.ios}
            onPress={() => props.onOpen(source)}
          />
        ))}
      </Menu>
    </NativeHost>
  );
}

/**
 * Android: a Material dropdown menu dropped from the chip, which is the same
 * chip as the one that opens one memory (a button with a full touch target
 * and a ripple), hosted as the menu's trigger.
 */
function AndroidMenu(props: r<SourcesMenuProps>) {
  const { tokens, size } = useTheme();
  const [open, setOpen] = useState(false);
  const memory = useNativeSymbol("memory", ICON_SIZE, "foreground");
  return (
    <NativeHost
      layout={{ alignSelf: "flex-start" }}
      minHeight={size.hit}
      matchContents={{ horizontal: true }}
    >
      <DropdownMenu
        expanded={open}
        onDismissRequest={() => setOpen(false)}
        color={androidColor(tokens.popover)}
      >
        <DropdownMenu.Trigger>
          <ComposeRNHostView matchContents>
            <SourcesChip
              caption={props.caption}
              onOpen={() => setOpen(true)}
              menu
            />
          </ComposeRNHostView>
        </DropdownMenu.Trigger>
        <DropdownMenu.Items>
          {props.sources.map((source: r<SuggestionSource>, index: number) => (
            <DropdownMenuItem
              key={source.memoryId}
              onClick={() => {
                setOpen(false);
                props.onOpen(source);
              }}
            >
              <DropdownMenuItem.Text>
                <ComposeText color={androidColor(tokens.foreground)}>
                  {memoryLabel(index)}
                </ComposeText>
              </DropdownMenuItem.Text>
              {memory.android === null ? null : (
                <DropdownMenuItem.LeadingIcon>
                  <ComposeIcon source={memory.android} size={ICON_SIZE} />
                </DropdownMenuItem.LeadingIcon>
              )}
            </DropdownMenuItem>
          ))}
        </DropdownMenu.Items>
      </DropdownMenu>
    </NativeHost>
  );
}

/**
 * The chip of a suggestion that came from several memories: it lists them in
 * the platform's own menu (the system menu on iOS, a Material dropdown on
 * Android), each of which opens its sources. A suggestion from one memory has
 * the chip alone, which opens that memory directly.
 */
export function SourcesMenu(props: r<SourcesMenuProps>) {
  return useTheme().platform === "ios" ? (
    <IosMenu {...props} />
  ) : (
    <AndroidMenu {...props} />
  );
}
