import {
  DropdownMenu,
  DropdownMenuItem,
  Icon as ComposeIcon,
  IconButton,
  Spacer,
  Text as ComposeText,
} from "@expo/ui/jetpack-compose";
import {
  background,
  clip,
  padding,
  semantics,
  Shapes,
  size as composeSize,
} from "@expo/ui/jetpack-compose/modifiers";
import { Image, Menu, Picker, Text as SwiftText } from "@expo/ui/swift-ui";
import {
  accessibilityLabel,
  buttonBorderShape,
  buttonStyle,
  controlSize,
  font,
  foregroundStyle,
  pickerStyle,
  tag,
} from "@expo/ui/swift-ui/modifiers";
import { useState } from "react";
import { ICONS, type IconName } from "../icons";
import { BAR_SYMBOL_SIZE, useNativeSymbol } from "../symbols";
import { CORNER } from "../theme/expressive";
import { useTheme } from "../theme/useTheme";
import { ICON_SIZE } from "./Icon";
import { androidColor } from "./nativeModifiers";
import { NativeHost } from "./NativeHost";
import type { SegmentOption } from "./SegmentedControl";

/** M3 Expressive menu items: a 20 dp leading icon, the group's 4 dp padding. */
const ITEM_ICON = 20;
const GROUP_PADDING = 4;

export type SelectMenuProps = {
  /** The button's symbol, such as `sort`. */
  icon: IconName;
  /** What a screen reader says for the button; the chosen option is added to it. */
  label: string;
  options: readonly SegmentOption[];
  selected: string;
  onSelect: (key: string) => void;
  /**
   * The button sits in the content (a list's header) rather than the control
   * layer: iOS draws it bordered instead of glass, since glass is for the
   * control layer only (ui.md 6.2, 6.5). Android's icon button is the same
   * either way.
   */
  inContent?: boolean;
};

function spoken(props: r<SelectMenuProps>): string {
  const current = props.options.find(
    (option: r<SegmentOption>) => option.key === props.selected,
  );
  return current === undefined
    ? props.label
    : `${props.label}, ${current.label}`;
}

/** iOS: the system menu on a glass button (bordered in the content), its options an inline picker, so the system marks the chosen one. */
function IosSelectMenu(props: r<SelectMenuProps>) {
  const { tokens } = useTheme();
  return (
    <NativeHost matchContents>
      <Menu
        label={
          <Image
            systemName={ICONS[props.icon].ios}
            modifiers={[
              font({ size: ICON_SIZE, weight: "semibold" }),
              foregroundStyle(tokens.foreground),
            ]}
          />
        }
        modifiers={[
          buttonStyle(props.inContent === true ? "bordered" : "glass"),
          buttonBorderShape("circle"),
          controlSize("regular"),
          accessibilityLabel(spoken(props)),
        ]}
      >
        <Picker
          selection={props.selected}
          onSelectionChange={(key: string) => props.onSelect(key)}
          modifiers={[pickerStyle("inline")]}
        >
          {props.options.map((option: r<SegmentOption>) => (
            <SwiftText key={option.key} modifiers={[tag(option.key)]}>
              {option.label}
            </SwiftText>
          ))}
        </Picker>
      </Menu>
    </NativeHost>
  );
}

/**
 * Android: Material's menu under an icon button, as M3 Expressive draws a menu
 * that picks one option (ui.md 1.10): the chosen item in tertiaryContainer with
 * the medium shape and a leading check, every item keeping the same leading
 * space so the labels line up.
 */
function AndroidSelectMenu(props: r<SelectMenuProps>) {
  const theme = useTheme();
  const { tokens } = theme;
  const [open, setOpen] = useState(false);
  const button = useNativeSymbol(props.icon, BAR_SYMBOL_SIZE, "foreground");
  const check = useNativeSymbol("check", ITEM_ICON, "accentForeground");
  return (
    <NativeHost size={{ width: theme.size.hit, height: theme.size.hit }}>
      <DropdownMenu
        expanded={open}
        onDismissRequest={() => setOpen(false)}
        color={androidColor(tokens.popover)}
      >
        <DropdownMenu.Trigger>
          <IconButton
            onClick={() => setOpen(true)}
            modifiers={[semantics({ contentDescription: spoken(props) })]}
          >
            {button.android === null ? null : (
              <ComposeIcon source={button.android} size={BAR_SYMBOL_SIZE} />
            )}
          </IconButton>
        </DropdownMenu.Trigger>
        <DropdownMenu.Items>
          {props.options.map((option: r<SegmentOption>) => {
            const chosen = option.key === props.selected;
            return (
              <DropdownMenuItem
                key={option.key}
                onClick={() => {
                  setOpen(false);
                  props.onSelect(option.key);
                }}
                modifiers={[
                  padding(GROUP_PADDING, 0, GROUP_PADDING, 0),
                  clip(Shapes.RoundedCorner(CORNER.medium)),
                  ...(chosen ? [background(tokens.container)] : []),
                  semantics({
                    contentDescription: chosen
                      ? `${option.label}, selected`
                      : option.label,
                  }),
                ]}
              >
                <DropdownMenuItem.Text>
                  <ComposeText
                    color={androidColor(
                      chosen ? tokens.accentForeground : tokens.foreground,
                    )}
                    style={{ typography: "bodyLarge" }}
                  >
                    {option.label}
                  </ComposeText>
                </DropdownMenuItem.Text>
                <DropdownMenuItem.LeadingIcon>
                  {chosen && check.android !== null ? (
                    <ComposeIcon source={check.android} size={ITEM_ICON} />
                  ) : (
                    <Spacer modifiers={[composeSize(ITEM_ICON, ITEM_ICON)]} />
                  )}
                </DropdownMenuItem.LeadingIcon>
              </DropdownMenuItem>
            );
          })}
        </DropdownMenu.Items>
      </DropdownMenu>
    </NativeHost>
  );
}

/**
 * An icon button that opens the platform's menu of options, one of them
 * chosen: a sort order, a filter. The system places the menu at the button, so
 * it follows the text size.
 */
export function SelectMenu(props: r<SelectMenuProps>) {
  return useTheme().platform === "ios" ? (
    <IosSelectMenu {...props} />
  ) : (
    <AndroidSelectMenu {...props} />
  );
}
