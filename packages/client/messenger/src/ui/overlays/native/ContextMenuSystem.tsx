import {
  Button,
  ContextMenu as SwiftContextMenu,
  Group,
  Host,
  Picker,
  RNHostView,
  Section,
  Text,
} from "@expo/ui/swift-ui";
import {
  accessibilityLabel,
  contentShape,
  disabled as disabledModifier,
  pickerStyle,
  shapes,
  tag,
} from "@expo/ui/swift-ui/modifiers";
import { useState, type ReactElement, type ReactNode } from "react";
import { View, type LayoutChangeEvent } from "react-native";
import { ICONS } from "../../icons";
import type { MenuItem } from "../../primitives/vocabulary";
import { useTheme } from "../../theme/useTheme";
import { offersNothing } from "./contextMenuSpec";
import type {
  ContextItem,
  ContextOffer,
  ContextReactions,
  ContextSection,
  ReactionOption,
} from "./contextMenuTypes";
import { menuRuns, type MenuRun } from "./menuItems";

type SystemContextMenuProps = ContextOffer & {
  id: string;
  /** The content as the menu lifts it, drawn once more in SwiftUI. */
  preview?: ReactElement;
  children: ReactNode;
};

/** The reactions as the system's palette, one row at the top of the menu with the person's own picked. Picking the one already picked is no change, so `remove` is its own item. */
function Palette(props: r<{ reactions: ContextReactions }>) {
  const { reactions } = props;
  const picked = reactions.options.find(
    (option: r<ReactionOption>) => option.picked === true,
  );
  return (
    <Picker
      label={reactions.label}
      selection={picked?.emoji ?? null}
      onSelectionChange={(emoji: string | null) => {
        if (emoji !== null) reactions.onReact(emoji);
      }}
      modifiers={[pickerStyle("palette")]}
    >
      {reactions.options.map((option: r<ReactionOption>) => (
        <Text
          key={option.emoji}
          modifiers={[
            tag(option.emoji),
            accessibilityLabel(option.accessibilityLabel),
          ]}
        >
          {option.emoji}
        </Text>
      ))}
    </Picker>
  );
}

/** One item: its words and SF Symbol (a section's items are words only, one leading edge), or two lines when it has a detail; a loss in the destructive role. */
function ItemButton(
  props: r<{
    item: ContextItem;
    onSelect: (key: string) => void;
    inSection?: boolean;
  }>,
): ReactElement {
  const { item } = props;
  const modifiers = [disabledModifier(item.disabled === true)];
  const onPress = () => props.onSelect(item.key);
  if (item.detail !== undefined)
    return (
      <Button key={item.key} onPress={onPress} modifiers={modifiers}>
        <Text>{item.label}</Text>
        <Text>{item.detail}</Text>
      </Button>
    );
  return (
    <Button
      key={item.key}
      label={item.label}
      {...(item.icon === undefined || props.inSection === true
        ? {}
        : { systemImage: ICONS[item.icon].ios })}
      {...(item.tone === "destructive" ? { role: "destructive" as const } : {})}
      onPress={onPress}
      modifiers={modifiers}
    />
  );
}

/** The actions in order; neighbours of one group are a section, which the system sets apart with a divider. */
function Actions(
  props: r<{ items: readonly MenuItem[]; onSelect: (key: string) => void }>,
) {
  return menuRuns(props.items).map((run: r<MenuRun>, index: number) =>
    run.group === undefined ? (
      run.items.map((item: r<MenuItem>) => (
        <ItemButton key={item.key} item={item} onSelect={props.onSelect} />
      ))
    ) : (
      <Section key={`${run.group}-${String(index)}`}>
        {run.items.map((item: r<MenuItem>) => (
          <ItemButton key={item.key} item={item} onSelect={props.onSelect} />
        ))}
      </Section>
    ),
  );
}

function Items(props: r<ContextOffer>) {
  const { reactions } = props;
  return (
    <>
      {reactions !== undefined && reactions.options.length > 0 && (
        <Palette reactions={reactions} />
      )}
      {reactions?.remove !== undefined && (
        <Button
          label={reactions.remove.label}
          systemImage={ICONS.close.ios}
          onPress={reactions.remove.onPress}
        />
      )}
      <Actions items={props.items} onSelect={props.onSelect} />
      {(props.sections ?? []).map((section: r<ContextSection>) => (
        <Section key={section.key} title={section.title}>
          {section.items.map((item: r<ContextItem>) => (
            <ItemButton
              key={item.key}
              item={item}
              onSelect={props.onSelect}
              inSection
            />
          ))}
        </Section>
      ))}
    </>
  );
}

/** The content's size as React Native laid it out, and what it was laid out for. */
type Drawn = { id: string; width: number; height: number };

/**
 * The system's own context menu, drawn in SwiftUI over the content (the
 * renderer when `modules/context-preview` is not in the build). The system
 * draws the lift, the blur, the dim and the haptic, and its shadow follows
 * the content's rounded shape; the content is the trigger, and `preview` (or
 * the content) is what lifts.
 *
 * The host ignores the safe area and is the content's size as React Native
 * lays it out (DR-18, `f8ae4b83`). Content under the transparent bar or the
 * composer is inside the safe area's inset, and a host that kept to it drew
 * the content that much further down, over the next row; a host sized from
 * its SwiftUI content could keep a size the content had outgrown (DR-09). The
 * hosted content is one native view. Its size holds for the `id` it was
 * measured for: a row the list reuses for another message is measured afresh.
 */
export function SystemContextMenu(props: r<SystemContextMenuProps>) {
  const theme = useTheme();
  // The lifted preview keeps the bubble's own corners, and the system's shadow follows them (DR-15, `635d7d97`).
  const shape = contentShape(
    shapes.roundedRectangle({
      cornerRadius: theme.radius.bubble,
      roundedCornerStyle: "continuous",
    }),
    "contextMenuPreview",
  );
  const [drawn, setDrawn] = useState<Drawn | null>(null);
  if (offersNothing(props)) return props.children;
  const size =
    drawn !== null && drawn.id === props.id
      ? { width: drawn.width, height: drawn.height }
      : undefined;
  const measure = (event: r<LayoutChangeEvent>) => {
    const { width, height } = event.nativeEvent.layout;
    if (
      drawn?.id !== props.id ||
      drawn.width !== width ||
      drawn.height !== height
    )
      setDrawn({ id: props.id, width, height });
  };
  return (
    <Host
      colorScheme={theme.scheme}
      ignoreSafeArea="all"
      {...(size === undefined ? {} : { style: size })}
    >
      <SwiftContextMenu>
        <SwiftContextMenu.Trigger>
          <Group modifiers={[shape]}>
            <RNHostView matchContents>
              <View collapsable={false} onLayout={measure}>
                {props.children}
              </View>
            </RNHostView>
          </Group>
        </SwiftContextMenu.Trigger>
        {props.preview !== undefined && (
          <SwiftContextMenu.Preview>
            <Group modifiers={[shape]}>
              <RNHostView matchContents>{props.preview}</RNHostView>
            </Group>
          </SwiftContextMenu.Preview>
        )}
        <SwiftContextMenu.Items>
          <Items {...props} />
        </SwiftContextMenu.Items>
      </SwiftContextMenu>
    </Host>
  );
}
