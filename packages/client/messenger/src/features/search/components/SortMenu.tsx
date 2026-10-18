import {
  DropdownMenu,
  DropdownMenuItem,
  Icon as ComposeIcon,
  IconButton,
  Text as ComposeText,
} from "@expo/ui/jetpack-compose";
import { semantics } from "@expo/ui/jetpack-compose/modifiers";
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
import { ICON_SIZE } from "../../../ui/components/Icon";
import { androidColor } from "../../../ui/components/nativeModifiers";
import { NativeHost } from "../../../ui/components/NativeHost";
import { ICONS } from "../../../ui/icons";
import { BAR_SYMBOL_SIZE, useNativeSymbol } from "../../../ui/symbols";
import { useTheme } from "../../../ui/theme/useTheme";
import { SEARCH_SORTS, type SearchSort } from "../state";

export type SortMenuProps = {
  selected: SearchSort;
  onSelect: (sort: SearchSort) => void;
};

/** What a screen reader says for the button: what it is, and the order in use. */
function labelOf(selected: SearchSort): string {
  const current = SEARCH_SORTS.find((sort) => sort.key === selected);
  return `Sort results, ${current?.label ?? ""}`;
}

/** iOS: the system menu on a bordered Sort button, its choices an inline picker, so the system marks the chosen one with a check. */
function IosSortMenu(props: r<SortMenuProps>) {
  const { tokens } = useTheme();
  return (
    <NativeHost matchContents>
      <Menu
        label={
          <Image
            systemName={ICONS.sort.ios}
            modifiers={[
              font({ size: ICON_SIZE, weight: "semibold" }),
              foregroundStyle(tokens.foreground),
            ]}
          />
        }
        modifiers={[
          // A button in the content, so a bordered one: glass is for the control layer only (ui.md 6.2, 6.5).
          buttonStyle("bordered"),
          buttonBorderShape("circle"),
          controlSize("regular"),
          accessibilityLabel(labelOf(props.selected)),
        ]}
      >
        <Picker
          selection={props.selected}
          onSelectionChange={(key: SearchSort) => props.onSelect(key)}
          modifiers={[pickerStyle("inline")]}
        >
          {SEARCH_SORTS.map((sort) => (
            <SwiftText key={sort.key} modifiers={[tag(sort.key)]}>
              {sort.label}
            </SwiftText>
          ))}
        </Picker>
      </Menu>
    </NativeHost>
  );
}

/**
 * Android: Material's dropdown menu under an icon button. The chosen order
 * ends with a check, so every label starts at the same edge (a leading check on
 * one item alone pushed its label out of line with the others).
 */
function AndroidSortMenu(props: r<SortMenuProps>) {
  const theme = useTheme();
  const { tokens, size } = theme;
  const [open, setOpen] = useState(false);
  // The size the app bar's symbols are drawn at at start, so the sort icon is there when the button first draws.
  const sort = useNativeSymbol("sort", BAR_SYMBOL_SIZE, "foreground");
  const check = useNativeSymbol("check", BAR_SYMBOL_SIZE, "foreground");
  return (
    <NativeHost size={{ width: size.hit, height: size.hit }}>
      <DropdownMenu
        expanded={open}
        onDismissRequest={() => setOpen(false)}
        color={androidColor(tokens.popover)}
      >
        <DropdownMenu.Trigger>
          <IconButton
            onClick={() => setOpen(true)}
            modifiers={[
              semantics({ contentDescription: labelOf(props.selected) }),
            ]}
          >
            {sort.android === null ? null : (
              <ComposeIcon source={sort.android} size={BAR_SYMBOL_SIZE} />
            )}
          </IconButton>
        </DropdownMenu.Trigger>
        <DropdownMenu.Items>
          {SEARCH_SORTS.map((choice) => (
            <DropdownMenuItem
              key={choice.key}
              onClick={() => {
                setOpen(false);
                props.onSelect(choice.key);
              }}
            >
              <DropdownMenuItem.Text>
                <ComposeText color={androidColor(tokens.foreground)}>
                  {choice.label}
                </ComposeText>
              </DropdownMenuItem.Text>
              {choice.key === props.selected && check.android !== null && (
                <DropdownMenuItem.TrailingIcon>
                  <ComposeIcon source={check.android} size={BAR_SYMBOL_SIZE} />
                </DropdownMenuItem.TrailingIcon>
              )}
            </DropdownMenuItem>
          ))}
        </DropdownMenu.Items>
      </DropdownMenu>
    </NativeHost>
  );
}

/**
 * The Sort button of Search results (ui.md 3.6) and the platform's own menu
 * under it: Relevance, Newest first, Oldest first, the chosen one marked with
 * a check. The system places the menu at the button (no coordinates of ours),
 * so it follows the text size.
 */
export function SortMenu(props: r<SortMenuProps>) {
  return useTheme().platform === "ios" ? (
    <IosSortMenu {...props} />
  ) : (
    <AndroidSortMenu {...props} />
  );
}
