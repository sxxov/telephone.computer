import { View } from "react-native";
import { IconButton } from "../../../controls/IconButton";
import { MessageInput } from "../../../fields/MessageInput";
import { COMPOSER } from "../../../theme/composer";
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
    // Switched off, or (the chat's capability not known yet) in its enabled look with nothing behind it: its place is final at first paint (OWN-6).
    <IconButton
      icon="add"
      accessibilityLabel={attach.label}
      onPress={NOTHING}
      {...(form === "pending" ? {} : { disabled: true })}
    />
  );
}

/**
 * Android (OWN-2, M3 Expressive, no glass): the row is Material's, each piece
 * its own. The Attach button is a standard icon button outside the field; the
 * field is a tonal capsule 56 dp tall at one line whose 28 dp corners stay as
 * it grows, so it is a rounded rectangle beyond one line and its curves never
 * cut the text (AD0-61), and it holds its text only (C145: no refine glyph);
 * Send is the filled icon button once there is something to send, as Google
 * Messages draws it, and until then a standard one at the disabled tone. The
 * pieces line up at the bottom as the field grows.
 */
export function ComposerRowAndroid(props: r<ComposerRowProps>) {
  const theme = useTheme();
  const { fieldHeight, fieldRadius } = COMPOSER.android;
  const disabled = props.disabled === true;
  const canSend = !disabled && props.canSend;
  // One line of the input is a touch target tall; the field's remaining height is shared above and below it.
  const around = Math.max(0, (fieldHeight - theme.size.hit) / 2);
  const beside = { height: fieldHeight, justifyContent: "center" } as const;
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "flex-end",
        gap: theme.layout.item,
      }}
    >
      {attachForm(props) === "none" ? null : (
        <View style={beside}>
          <Attach {...props} />
        </View>
      )}
      <View
        style={{
          flex: 1,
          flexDirection: "row",
          alignItems: "flex-end",
          paddingVertical: around,
          borderRadius: fieldRadius,
          // The conversation's quiet fill, set apart from the canvas it sits on (T12): the inset grey was 2 levels from it in light.
          backgroundColor: theme.color.surface.conversation.quiet,
          overflow: "hidden",
        }}
      >
        <MessageInput
          value={props.text}
          onChange={props.onChange}
          placeholder={props.placeholder}
          layout={{ flex: "fill" }}
          {...(props.focusAsks === undefined
            ? {}
            : { focusAsks: props.focusAsks })}
          {...(props.onLinesRead === undefined
            ? {}
            : { onRead: props.onLinesRead })}
          {...(disabled ? { disabled: true } : {})}
        />
      </View>
      <View style={beside}>
        <IconButton
          icon="send"
          emphasis={canSend ? "primary" : "tertiary"}
          accessibilityLabel={props.sendLabel}
          onPress={props.onSend}
          disabled={!canSend}
        />
      </View>
    </View>
  );
}
