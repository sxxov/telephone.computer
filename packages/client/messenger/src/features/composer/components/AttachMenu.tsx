import {
  DropdownMenu,
  DropdownMenuItem,
  FilledTonalIconButton,
  Icon as ComposeIcon,
  Text as ComposeText,
} from "@expo/ui/jetpack-compose";
import { semantics } from "@expo/ui/jetpack-compose/modifiers";
import { Button, Image, Menu } from "@expo/ui/swift-ui";
import {
  accessibilityLabel,
  buttonBorderShape,
  buttonStyle,
  controlSize,
  disabled as disabledModifier,
  font,
  foregroundStyle,
  frame,
} from "@expo/ui/swift-ui/modifiers";
import { useState } from "react";
import { ICON_SIZE } from "../../../ui/components/Icon";
import { androidColor } from "../../../ui/components/nativeModifiers";
import { NativeHost } from "../../../ui/components/NativeHost";
import { ICONS, type IconName } from "../../../ui/icons";
import { useNativeSymbol } from "../../../ui/symbols";
import { useTheme } from "../../../ui/theme/useTheme";
import type { AttachChoice } from "../attachment";
import { ROUND_GLYPH_BOX } from "./ComposerRowIos";

/** The words and symbol of each thing the person can attach. */
const CHOICES: readonly {
  choice: AttachChoice;
  label: string;
  icon: IconName;
}[] = [
  { choice: "photo", label: "Photo", icon: "photo" },
  { choice: "file", label: "File", icon: "document" },
  { choice: "location", label: "Location", icon: "location" },
];

export type AttachMenuProps = {
  /** What the chat takes (the runtime's read of its room features, M15). */
  choices: readonly AttachChoice[];
  /** The chat cannot send, so there is nothing to attach to. */
  disabled: boolean;
  onChoose: (choice: AttachChoice) => void;
};

/** The choices the chat takes, in the menu's order. */
function offeredOf(choices: readonly AttachChoice[]) {
  return CHOICES.filter(({ choice }) => choices.includes(choice));
}

/**
 * iOS: the system menu on the Attach button, which is the glass circle every
 * round button in the composer is, with the plus in it. It is a SwiftUI view
 * with no host of its own: it sits in the composer's one glass group, beside
 * the field and Send (see `ComposerRowIos`).
 */
function IosAttach(props: r<AttachMenuProps>) {
  const { tokens } = useTheme();
  return (
    <Menu
      label={
        <Image
          systemName={ICONS.add.ios}
          modifiers={[
            font({ size: ICON_SIZE, weight: "semibold" }),
            foregroundStyle(props.disabled ? tokens.subtle : tokens.foreground),
            frame({ width: ROUND_GLYPH_BOX, height: ROUND_GLYPH_BOX }),
          ]}
        />
      }
      modifiers={[
        buttonStyle("glass"),
        buttonBorderShape("circle"),
        controlSize("regular"),
        disabledModifier(props.disabled),
        accessibilityLabel("Attach"),
      ]}
    >
      {offeredOf(props.choices).map(({ choice, label, icon }) => (
        <Button
          key={choice}
          label={label}
          systemImage={ICONS[icon].ios}
          onPress={() => props.onChoose(choice)}
        />
      ))}
    </Menu>
  );
}

/** Android: a tonal icon button with the plus, which drops Material's menu of what can be attached. */
function AndroidAttach(props: r<AttachMenuProps>) {
  const theme = useTheme();
  const { tokens, size } = theme;
  const [open, setOpen] = useState(false);
  const add = useNativeSymbol("add", ICON_SIZE, "foreground");
  const photo = useNativeSymbol("photo", ICON_SIZE, "foreground");
  const document = useNativeSymbol("document", ICON_SIZE, "foreground");
  const location = useNativeSymbol("location", ICON_SIZE, "foreground");
  const leadingOf = (icon: IconName) =>
    ({ photo, document, location })[icon as "photo" | "document" | "location"]
      .android;
  // The button is Material's own 40 dp container in a 48 dp touch area; a negative margin gives the room back to the row.
  const spare = Math.max(0, size.hit - size.iconButton) / 2;
  return (
    <NativeHost
      layout={spare === 0 ? undefined : { margin: -spare }}
      size={{ width: size.hit, height: size.hit }}
    >
      <DropdownMenu
        expanded={open}
        onDismissRequest={() => setOpen(false)}
        color={androidColor(tokens.popover)}
      >
        <DropdownMenu.Trigger>
          <FilledTonalIconButton
            onClick={() => setOpen(true)}
            enabled={!props.disabled}
            colors={{
              containerColor: androidColor(tokens.secondary),
              contentColor: androidColor(tokens.foreground),
              disabledContainerColor: androidColor(tokens.disabled),
              disabledContentColor: androidColor(tokens.subtle),
            }}
            modifiers={[semantics({ contentDescription: "Attach" })]}
          >
            {add.android === null ? null : (
              <ComposeIcon source={add.android} size={ICON_SIZE} />
            )}
          </FilledTonalIconButton>
        </DropdownMenu.Trigger>
        <DropdownMenu.Items>
          {offeredOf(props.choices).map(({ choice, label, icon }) => {
            const leading = leadingOf(icon);
            return (
              <DropdownMenuItem
                key={choice}
                onClick={() => {
                  setOpen(false);
                  props.onChoose(choice);
                }}
              >
                <DropdownMenuItem.Text>
                  <ComposeText color={androidColor(tokens.foreground)}>
                    {label}
                  </ComposeText>
                </DropdownMenuItem.Text>
                {leading === null ? null : (
                  <DropdownMenuItem.LeadingIcon>
                    <ComposeIcon source={leading} size={ICON_SIZE} />
                  </DropdownMenuItem.LeadingIcon>
                )}
              </DropdownMenuItem>
            );
          })}
        </DropdownMenu.Items>
      </DropdownMenu>
    </NativeHost>
  );
}

/**
 * The Attach button and what it offers (M8): a photo, a file, or where the
 * person is, each only when the chat takes that kind. It is the platform's own
 * menu on the button: the system menu on iOS (a SwiftUI view for the
 * composer's host), a Material dropdown menu in a host of its own on Android
 * (C132).
 */
export function AttachMenu(props: r<AttachMenuProps>) {
  return useTheme().platform === "ios" ? (
    <IosAttach {...props} />
  ) : (
    <AndroidAttach {...props} />
  );
}
