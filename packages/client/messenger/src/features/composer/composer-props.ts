import type { ComposerProps } from "../../ui/domain/conversation/composer/types";
import type { IconName } from "../../ui/icons";
import { attachItems, choiceOf } from "./attach-items";
import { draftAttachmentLabel } from "./attachment";
import type { ComposerModel } from "./hooks/useComposer";
import { composerNotices, type Notice } from "./notices";

/** What the composer shows of the chat's draft, for the kit's `Composer` (everything but the reply's strip and `asking`). */
type DraftComposerProps = Omit<ComposerProps, "strip" | "asking">;

function attachmentIcon(model: r<ComposerModel>): IconName {
  const { attachment } = model;
  if (attachment === null || !("file" in attachment)) return "location";
  return attachment.file.kind === "image" ? "photo" : "document";
}

/** What is attached, with the way to take it off. */
function attachmentProps(
  model: r<ComposerModel>,
): ComposerProps["attachment"] | null {
  const { attachment } = model;
  if (attachment === null) return null;
  const label = draftAttachmentLabel(attachment);
  return {
    label,
    icon: attachmentIcon(model),
    accessibilityLabel: `Remove attachment: ${label}`,
    onRemove: model.removeAttachment,
  };
}

/** A notice as the kit draws it: a waiting send has a button that delivers it now. */
function noticeProps(notice: r<Notice>, retry: () => void) {
  return {
    key: notice.key,
    text: notice.text,
    tone: notice.tone,
    ...(notice.icon === undefined ? {} : { icon: notice.icon }),
    ...(notice.tryNow
      ? {
          action: {
            label: "Try now",
            accessibilityLabel: "Try sending now",
            onPress: retry,
          },
        }
      : {}),
  };
}

/**
 * The composer's state as the kit's `Composer` takes it (ui.md 3.2): the
 * draft and Send, Attach with what the chat takes, what is attached and what
 * the person is told (the field holds only its text: refining is the reply
 * sheet's Ask field, C145). A chat that takes no messages from here has the field and every
 * button switched off.
 */
export function composerProps(model: r<ComposerModel>): DraftComposerProps {
  const attachment = attachmentProps(model);
  return {
    text: model.text,
    onChange: model.setText,
    // "Not known yet" is not "no" (OWN-6): the enabled field at its final height until the runtime answers.
    placeholder:
      model.known && !model.sends ? "Sending is not available here" : "Message",
    disabled: model.known && !model.sends,
    ...(model.known ? {} : { pending: true }),
    canSend: model.canSend,
    focusAsks: model.focusAsks,
    onLinesRead: model.noteLines,
    onSend: model.send,
    sendLabel: "Send",
    attach: {
      label: "Attach",
      items: attachItems(model.attachChoices),
      onSelect: (key: string) => {
        const choice = choiceOf(key);
        if (choice !== null) model.attach(choice);
      },
    },
    ...(attachment === null || attachment === undefined ? {} : { attachment }),
    notices: composerNotices(model).map((notice: r<Notice>) =>
      noticeProps(notice, model.retry),
    ),
  };
}
