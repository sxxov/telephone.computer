import { View } from "react-native";
import { IconButton } from "../../../controls/IconButton";
import { MessageInput } from "../../../fields/MessageInput";
import { useTheme } from "../../../theme/useTheme";
import { attachForm, NOTHING } from "./attach";
import type { ComposerRowProps } from "./types";

/** The Attach button: the menu's trigger, or the same glyph switched off. */
function Attach(props: r<ComposerRowProps>) {
  const form = attachForm(props);
  const { attach } = props;
  if (form === "none" || attach === undefined) return null;
  return form === "menu" ? (
    <IconButton
      icon="add"
      accessibilityLabel={attach.label}
      menu={{ items: attach.items, onSelect: attach.onSelect }}
    />
  ) : (
    <IconButton
      icon="add"
      accessibilityLabel={attach.label}
      onPress={NOTHING}
      disabled
    />
  );
}

/**
 * Android: the row is Material's, each piece its own: the Attach button, the
 * field on a tonal capsule with the refine glyph inside it, and Send as the
 * filled icon button. The pieces line up at the bottom as the field grows.
 * The field's corner is half its one-line height, as iOS's glass field is: a
 * capsule at one line, a rounded rectangle beyond it, so its curves never
 * cut the text or the refine glyph (AD0-61).
 */
export function ComposerRowAndroid(props: r<ComposerRowProps>) {
  const theme = useTheme();
  const { refine } = props;
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "flex-end",
        gap: theme.layout.item,
      }}
    >
      <Attach {...props} />
      <View
        style={{
          flex: 1,
          flexDirection: "row",
          alignItems: "flex-end",
          borderRadius: theme.radius.messageField,
          backgroundColor: theme.color.surface.screen.inset,
          overflow: "hidden",
        }}
      >
        <MessageInput
          value={props.text}
          onChange={props.onChange}
          placeholder={props.placeholder}
          layout={{ flex: "fill" }}
          beforeAccessory={refine !== undefined}
          {...(props.disabled === true ? { disabled: true } : {})}
        />
        {refine === undefined ? null : (
          <IconButton
            icon="wand"
            emphasis="tertiary"
            accessibilityLabel={refine.label}
            onPress={refine.onPress ?? NOTHING}
            disabled={props.disabled === true || refine.onPress === null}
          />
        )}
      </View>
      <IconButton
        icon="send"
        emphasis="primary"
        accessibilityLabel={props.sendLabel}
        onPress={props.onSend}
        disabled={props.disabled === true || !props.canSend}
      />
    </View>
  );
}
