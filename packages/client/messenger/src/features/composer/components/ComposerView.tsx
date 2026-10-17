import type { ReactNode } from "react";
import { Pressable, View } from "react-native";
import { GlassGroup, GlassSurface } from "../../../ui/components/GlassSurface";
import { ICON_SIZE, Icon } from "../../../ui/components/Icon";
import { pressFeedback } from "../../../ui/components/press";
import { Text } from "../../../ui/components/Text";
import type { IconName } from "../../../ui/icons";
import { useTheme } from "../../../ui/theme/useTheme";
import { draftAttachmentLabel } from "../attachment";
import type { ComposerModel } from "../hooks/useComposer";
import { composerNotices, type Notice } from "../notices";
import type { ReplyContext } from "../reply-context";
import { ComposerRowIos } from "./ComposerRowIos";
import { MessageInput } from "./MessageInput";

export type ComposerViewProps = {
  model: ComposerModel;
  reply: ReplyContext | null;
  /** The Attach button with its menu (`AttachMenu`), which the platform draws and opens itself. */
  attach: ReactNode;
  /** Opens the refine panel; null when there is nothing to refine for. */
  onRefine: (() => void) | null;
  /** The reply sheet's strip: it floats above the rest, in the same glass group; null when there is none. */
  strip: ReactNode;
};

const ROW_GAP = 8;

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
            {...pressFeedback(theme, {})}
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

/** A small round control inside a bar: a full touch target around a 22 pt icon, with the platform's press feedback. */
export function BarButton(
  props: r<{
    label: string;
    icon: IconName;
    onPress: () => void;
    disabled?: boolean;
  }>,
) {
  const theme = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.label}
      accessibilityState={{ disabled: props.disabled === true }}
      disabled={props.disabled === true}
      onPress={props.onPress}
      {...pressFeedback(
        theme,
        {
          width: theme.size.hit,
          height: theme.size.hit,
          borderRadius: theme.size.hit / 2,
          alignItems: "center",
          justifyContent: "center",
        },
        { borderless: true },
      )}
    >
      <Icon
        name={props.icon}
        size={props.icon === "close" ? 18 : ICON_SIZE}
        color={props.disabled === true ? "subtle" : "primary"}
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
        <Icon name={attachmentIcon(props.model)} size={18} color="primary" />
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
        <Icon name="reply" size={18} color="primary" />
        <View style={{ flex: 1, paddingVertical: theme.space.sm }}>
          <Text role="callout" strong numberOfLines={1}>
            {title}
          </Text>
          {reply.text !== null && (
            <Text role="caption" color="mutedForeground" numberOfLines={1}>
              {reply.text}
            </Text>
          )}
        </View>
        <BarButton label="Cancel reply" icon="close" onPress={props.onCancel} />
      </View>
    </GlassSurface>
  );
}

/** Android's Send: a filled disc with the Material Send symbol in it, which ripples on the fill. */
function SendButton(props: r<{ model: ComposerModel }>) {
  const theme = useTheme();
  const ready = props.model.canSend;
  const box = {
    width: theme.size.hit,
    height: theme.size.hit,
    alignItems: "center",
    justifyContent: "center",
  } as const;
  return (
    <View
      style={{
        width: theme.size.hit,
        height: theme.size.hit,
        borderRadius: theme.size.hit / 2,
        overflow: "hidden",
        backgroundColor: ready ? theme.tokens.primary : theme.tokens.disabled,
      }}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Send"
        testID="composer-send"
        accessibilityState={{ disabled: !ready }}
        disabled={!ready}
        onPress={props.model.send}
        {...pressFeedback(theme, box, {
          ripple: theme.tokens.pressedOnPrimary,
        })}
      >
        <Icon
          name="send"
          size={ICON_SIZE}
          color={ready ? "primaryForeground" : "subtle"}
        />
      </Pressable>
    </View>
  );
}

/** Android's field: the text input and the refine wand inside it, on a tonal surface. */
function FieldAndroid(props: r<Pick<ComposerViewProps, "model" | "onRefine">>) {
  const theme = useTheme();
  const { model } = props;
  return (
    <GlassSurface radius={theme.radius.capsule} layout={{ flex: 1 }}>
      <View style={{ flexDirection: "row", alignItems: "flex-end" }}>
        <MessageInput model={model} />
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

/** Android's row: the attach button, the field with the wand, and Send, each its own Material piece. */
function RowAndroid(props: r<ComposerViewProps>) {
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "flex-end",
        gap: ROW_GAP,
      }}
    >
      {props.attach}
      <FieldAndroid model={props.model} onRefine={props.onRefine} />
      <SendButton model={props.model} />
    </View>
  );
}

/**
 * The composer, floating over the timeline: the reply sheet's strip, waiting
 * and problem notices, what is attached, the reply being written, then the
 * attach button, the field with the refine wand, and Send. On iOS the pieces
 * above the row share one glass group, and the row is one glass group of its
 * own in its SwiftUI host (React Native glass and SwiftUI glass cannot share
 * a container); on Android it is Material surfaces. Sending is always a tap on
 * Send, which is disabled until there is something to send. There is no
 * microphone.
 */
export function ComposerView(props: r<ComposerViewProps>) {
  const { model } = props;
  const ios = useTheme().platform === "ios";
  const notices = composerNotices(model);
  const above =
    (props.strip !== null && props.strip !== undefined) ||
    notices.length > 0 ||
    model.attachment !== null ||
    props.reply !== null;
  return (
    <View style={{ gap: ROW_GAP }}>
      {above && (
        <GlassGroup gap={ROW_GAP}>
          {props.strip}
          {notices.map((notice: r<Notice>) => (
            <NoticePill
              key={notice.key}
              notice={notice}
              onTryNow={model.retry}
            />
          ))}
          <AttachmentChip model={model} />
          {props.reply !== null && (
            <ReplyBar reply={props.reply} onCancel={model.cancelReply} />
          )}
        </GlassGroup>
      )}
      {ios ? (
        <ComposerRowIos
          model={model}
          attach={props.attach}
          onRefine={props.onRefine}
        />
      ) : (
        <RowAndroid {...props} />
      )}
    </View>
  );
}
