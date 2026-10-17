import { Pressable, TextInput, View } from "react-native";
import { GlassIconButton } from "../../../ui/components/GlassIconButton";
import { GlassSurface } from "../../../ui/components/GlassSurface";
import { ICON_SIZE, Icon } from "../../../ui/components/Icon";
import { Text } from "../../../ui/components/Text";
import type { IconName } from "../../../ui/icons";
import { HIT_TARGET } from "../../../ui/theme/scale";
import { useTheme } from "../../../ui/theme/useTheme";
import { draftAttachmentLabel } from "../attachment";
import type { ComposerModel } from "../hooks/useComposer";
import { composerNotices, type Notice } from "../notices";
import type { ReplyContext } from "../reply-context";

export type ComposerViewProps = {
  model: ComposerModel;
  reply: ReplyContext | null;
  /** Opens the attach menu. */
  onAttach: () => void;
  /** Opens the refine panel; null when there is nothing to refine for. */
  onRefine: (() => void) | null;
};

const ROW_GAP = 8;
const FIELD_MAX_HEIGHT = 140;
// The Send symbol on iOS is the button itself, as in Messages.
const SEND_SYMBOL = 32;

/** What the person is told above the composer: a waiting send, a refusal, a problem. */
function NoticePill(props: r<{ notice: Notice; onTryNow: () => void }>) {
  const theme = useTheme();
  const { notice } = props;
  const body = (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: theme.space.sm,
        minHeight: 32,
        paddingHorizontal: theme.space.md,
        paddingVertical: theme.space.xs,
      }}
    >
      <Icon name={notice.icon} size={16} color={notice.color} />
      <View style={{ flexShrink: 1 }}>
        <Text role="caption" strong color={notice.color}>
          {notice.text}
        </Text>
      </View>
    </View>
  );
  return (
    <View style={{ alignItems: "center" }}>
      <GlassSurface radius={theme.radius.capsule}>
        {notice.tryNow ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={notice.text}
            accessibilityHint="Tries to send now"
            onPress={props.onTryNow}
          >
            {body}
          </Pressable>
        ) : (
          <View accessibilityLiveRegion="polite" accessible>
            {body}
          </View>
        )}
      </GlassSurface>
    </View>
  );
}

function attachmentIcon(model: r<ComposerModel>): IconName {
  const { attachment } = model;
  if (attachment === null || !("file" in attachment)) return "location";
  return attachment.file.kind === "image" ? "photo" : "document";
}

/** A small round control inside a bar: a 44 pt target around a 22 pt icon. */
function BarButton(
  props: r<{
    label: string;
    icon: IconName;
    onPress: () => void;
    disabled?: boolean;
  }>,
) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.label}
      accessibilityState={{ disabled: props.disabled === true }}
      disabled={props.disabled === true}
      onPress={props.onPress}
      style={{
        width: HIT_TARGET,
        height: HIT_TARGET,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <Icon
        name={props.icon}
        size={props.icon === "close" ? 18 : 22}
        color={props.disabled === true ? "labelTertiary" : "tint"}
      />
    </Pressable>
  );
}

/** What is attached, with a button that takes it off. */
function AttachmentChip(props: r<{ model: ComposerModel }>) {
  const theme = useTheme();
  const { attachment } = props.model;
  if (attachment === null) return null;
  return (
    <GlassSurface radius={theme.radius.card}>
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: theme.space.sm,
          paddingLeft: theme.space.md,
        }}
      >
        <Icon name={attachmentIcon(props.model)} size={18} color="tint" />
        <View style={{ flex: 1 }}>
          <Text role="callout" numberOfLines={1}>
            {draftAttachmentLabel(attachment)}
          </Text>
        </View>
        <BarButton
          label="Remove attachment"
          icon="close"
          onPress={props.model.removeAttachment}
        />
      </View>
    </GlassSurface>
  );
}

/** While the person replies: the Reply icon, whom it answers and a line of their message, and a button that drops the reply. */
function ReplyBar(props: r<{ reply: ReplyContext; onCancel: () => void }>) {
  const theme = useTheme();
  const { reply } = props;
  const title =
    reply.name === null
      ? "Reply to an earlier message"
      : `Reply to ${reply.name}`;
  return (
    <GlassSurface radius={theme.radius.card}>
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: theme.space.sm,
          paddingLeft: theme.space.md,
        }}
      >
        <Icon name="reply" size={18} color="tint" />
        <View style={{ flex: 1, paddingVertical: theme.space.sm }}>
          <Text role="callout" strong numberOfLines={1}>
            {title}
          </Text>
          {reply.text !== null && (
            <Text role="caption" color="labelSecondary" numberOfLines={1}>
              {reply.text}
            </Text>
          )}
        </View>
        <BarButton label="Cancel reply" icon="close" onPress={props.onCancel} />
      </View>
    </GlassSurface>
  );
}

/**
 * Send. On iOS it is the Send symbol alone (a filled circle with the arrow in
 * it), in the tint when there is something to send and tertiary when not. On
 * Android it is a filled disc with the Material Send symbol in it.
 */
function SendButton(props: r<{ model: ComposerModel }>) {
  const theme = useTheme();
  const ready = props.model.canSend;
  const ios = theme.platform === "ios";
  const disc = ready ? theme.colors.tint : theme.colors.disabledFill;
  const readyColor = ios ? "tint" : "onTint";
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Send"
      testID="composer-send"
      accessibilityState={{ disabled: !ready }}
      disabled={!ready}
      onPress={props.model.send}
      style={{
        width: HIT_TARGET,
        height: HIT_TARGET,
        borderRadius: HIT_TARGET / 2,
        alignItems: "center",
        justifyContent: "center",
        ...(ios ? {} : { backgroundColor: disc }),
      }}
    >
      <Icon
        name="send"
        size={ios ? SEND_SYMBOL : ICON_SIZE}
        color={ready ? readyColor : "labelTertiary"}
      />
    </Pressable>
  );
}

/** The text field with the refine wand inside it, on its own glass capsule. */
function Field(props: r<Pick<ComposerViewProps, "model" | "onRefine">>) {
  const theme = useTheme();
  const { model } = props;
  const type = theme.type.body;
  return (
    <GlassSurface radius={theme.radius.capsule} layout={{ flex: 1 }}>
      <View style={{ flexDirection: "row", alignItems: "flex-end" }}>
        <TextInput
          accessibilityLabel="Message"
          testID="composer-input"
          multiline
          editable={model.sends}
          onChangeText={model.setText}
          placeholder={
            model.sends ? "Message" : "Sending is not available here"
          }
          placeholderTextColor={theme.colors.labelSecondary}
          value={model.text}
          style={{
            flex: 1,
            minHeight: HIT_TARGET,
            maxHeight: FIELD_MAX_HEIGHT,
            paddingLeft: theme.space.lg,
            paddingVertical: (HIT_TARGET - type.lineHeight) / 2,
            fontSize: type.fontSize,
            lineHeight: type.lineHeight,
            color: theme.colors.label,
          }}
        />
        <BarButton
          label="Refine with a prompt"
          icon="wand"
          disabled={props.onRefine === null || !model.sends}
          onPress={props.onRefine ?? (() => undefined)}
        />
      </View>
    </GlassSurface>
  );
}

/**
 * The composer, floating over the timeline: waiting and problem notices, what
 * is attached, the reply being written, then the attach button, the field with
 * the refine wand, and Send. Sending is always a tap on Send, which is
 * disabled until there is something to send. There is no microphone.
 */
export function ComposerView(props: r<ComposerViewProps>) {
  const { model } = props;
  return (
    <View style={{ gap: ROW_GAP }}>
      {composerNotices(model).map((notice: r<Notice>) => (
        <NoticePill key={notice.key} notice={notice} onTryNow={model.retry} />
      ))}
      <AttachmentChip model={model} />
      {props.reply !== null && (
        <ReplyBar reply={props.reply} onCancel={model.cancelReply} />
      )}
      <View
        style={{
          flexDirection: "row",
          alignItems: "flex-end",
          gap: ROW_GAP,
        }}
      >
        <GlassIconButton
          label="Attach"
          icon="add"
          disabled={!model.sends}
          onPress={props.onAttach}
        />
        <Field model={model} onRefine={props.onRefine} />
        <SendButton model={model} />
      </View>
    </View>
  );
}
