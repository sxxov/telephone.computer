import {
  Icon as ComposeIcon,
  IconButton as ComposeIconButton,
  TooltipBox,
  type TooltipBoxRef,
} from "@expo/ui/jetpack-compose";
import { semantics } from "@expo/ui/jetpack-compose/modifiers";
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
  font,
  foregroundStyle,
  frame,
  padding,
} from "@expo/ui/swift-ui/modifiers";
import { useRef, useState } from "react";
import type { Layout as Placement } from "../../primitives/placement";
import { androidColor, iosHitArea } from "../../primitives/nativeModifiers";
import { useGlyphBox } from "../../primitives/iconSize";
import { NativeHost } from "../../primitives/NativeHost";
import { ICONS } from "../../icons";
import { NativeText } from "../../primitives/NativeText";
import { useNativeSymbol } from "../../symbols";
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
                font({ size: glyph }),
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
 * on a tap and kept until the next tap anywhere.
 */
export function AndroidInfoPopover(
  props: r<{ explanation: Explanation; layout: Placement }>,
) {
  const theme = useTheme();
  const { color } = theme;
  const tooltip = useRef<TooltipBoxRef>(null);
  const info = useNativeSymbol("info", "iconButton", "secondary");
  const { explanation } = props;
  return (
    <NativeHost
      layout={props.layout}
      size={{ width: theme.size.hit, height: theme.size.hit }}
    >
      <TooltipBox ref={tooltip} isPersistent>
        <TooltipBox.RichTooltip
          containerColor={color.surface.modal.base}
          titleContentColor={color.text.primary}
          contentColor={color.text.secondary}
        >
          <TooltipBox.RichTooltip.Title>
            <NativeText textStyle="sectionHeader">
              {explanation.title}
            </NativeText>
          </TooltipBox.RichTooltip.Title>
          <TooltipBox.RichTooltip.Text>
            <NativeText textStyle="supporting">{explanation.body}</NativeText>
          </TooltipBox.RichTooltip.Text>
        </TooltipBox.RichTooltip>
        <ComposeIconButton
          onClick={() => void tooltip.current?.show()}
          modifiers={[
            semantics({ contentDescription: explanation.accessibilityLabel }),
          ]}
        >
          {info.android === null ? null : (
            <ComposeIcon
              source={info.android}
              size={info.size}
              tint={androidColor(color.text.secondary)}
            />
          )}
        </ComposeIconButton>
      </TooltipBox>
    </NativeHost>
  );
}
