import {
  Button as SwiftButton,
  Image,
  Popover,
  VStack,
} from "@expo/ui/swift-ui";
import {
  accessibilityLabel,
  buttonStyle,
  fixedSize,
  foregroundStyle,
  frame,
  padding,
} from "@expo/ui/swift-ui/modifiers";
import { HeaderHeightContext } from "expo-router/react-navigation";
import { useContext, useState } from "react";
import { InfoPopoverView } from "../../../../modules/material-expressive";
import { useModuleIcon } from "../../controls/look";
import type { Layout as Placement } from "../../primitives/placement";
import { iosHitArea } from "../../primitives/nativeModifiers";
import { useGlyphBox } from "../../primitives/iconSize";
import { NativeHost } from "../../primitives/NativeHost";
import { ICONS } from "../../icons";
import { NativeText } from "../../primitives/NativeText";
import { standaloneFont, useGlyphSize } from "../../symbols";
import { useTheme } from "../../theme/useTheme";

/** What an (i) explains, and how a screen reader names it. */
export type Explanation = {
  title: string;
  body: string;
  accessibilityLabel: string;
};

/** The widest a popover's text runs before it wraps, as the system's own popovers read. */
const READABLE_WIDTH = 280;

/**
 * iOS: the (i) as a borderless symbol button in a 44 pt target, and a
 * SwiftUI popover anchored to it (shown as a popover on iPhone too, not a
 * sheet) with the heading and the explanation in their type styles.
 */
export function IosInfoPopover(
  props: r<{ explanation: Explanation; layout: Placement }>,
) {
  const theme = useTheme();
  const glyph = useGlyphBox("iconButton");
  const [open, setOpen] = useState(false);
  const { explanation } = props;
  const show = () => setOpen(true);
  return (
    <NativeHost layout={props.layout} matchContents>
      <Popover isPresented={open} onIsPresentedChange={setOpen}>
        <Popover.Trigger>
          <SwiftButton
            onPress={show}
            modifiers={[
              buttonStyle("borderless"),
              accessibilityLabel(explanation.accessibilityLabel),
              ...iosHitArea(theme.size.hit, show, true),
            ]}
          >
            <Image
              systemName={ICONS.info.ios}
              modifiers={[
                standaloneFont(glyph),
                foregroundStyle(theme.color.text.secondary),
              ]}
            />
          </SwiftButton>
        </Popover.Trigger>
        <Popover.Content>
          <VStack
            alignment="leading"
            spacing={theme.spacing[2]}
            modifiers={[
              padding({ all: theme.spacing[6] }),
              frame({ maxWidth: READABLE_WIDTH, alignment: "leading" }),
              // The popover takes the height its wrapped text needs: it is sized from the content's ideal size, which was one line (AD1-30).
              fixedSize({ horizontal: false, vertical: true }),
            ]}
          >
            <NativeText textStyle="sectionHeader">
              {explanation.title}
            </NativeText>
            <NativeText textStyle="supporting">{explanation.body}</NativeText>
          </VStack>
        </Popover.Content>
      </Popover>
    </NativeHost>
  );
}

/**
 * Android: the (i) as Material's standard icon button, and M3's rich tooltip
 * anchored to it (a heading and the explanation on the modal surface), shown
 * on a tap and kept until the next tap anywhere. It opens above the (i), and
 * below it when the page has no room above (the status bar and the top app
 * bar are not the page's, AD1-20): the Material module's own tooltip box takes
 * the room the header leaves.
 */
export function AndroidInfoPopover(
  props: r<{ explanation: Explanation; layout: Placement }>,
) {
  const theme = useTheme();
  const { color } = theme;
  const icon = useModuleIcon("info", "iconButton");
  const glyph = useGlyphSize("iconButton");
  // The header's height is the room above the page, the status bar's included.
  const clearTop = useContext(HeaderHeightContext) ?? 0;
  const { explanation } = props;
  return (
    <NativeHost
      layout={props.layout}
      size={{ width: theme.size.hit, height: theme.size.hit }}
    >
      <InfoPopoverView
        title={explanation.title}
        body={explanation.body}
        description={explanation.accessibilityLabel}
        // The touch target keeps its room until the symbol is drawn.
        icon={icon}
        iconSize={glyph}
        iconColor={color.text.secondary}
        containerColor={color.surface.modal.base}
        titleColor={color.text.primary}
        contentColor={color.text.secondary}
        clearTop={clearTop}
      />
    </NativeHost>
  );
}
