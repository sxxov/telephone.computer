import type { ReactElement } from "react";
import { ContextMenu } from "../../../ui";
import { COMPOSER_DOCK_ID, reactionsViewId } from "../view-ids";
import {
  contextItems,
  contextReactions,
  contextSections,
  selectContext,
} from "../context-items";
import type { BubbleView } from "../bubble-view";
import type { MessageMenu } from "../message-menu-actions";

export type MessageMenuViewProps = {
  menu: MessageMenu;
  /** The message's id: the bubble's measured size holds for this message only. */
  id: string;
  /** The bubble, drawn in the timeline's row; a long press on it opens the menu. */
  children: ReactElement;
  /** The bubble as the menu shows it above the items. */
  preview: ReactElement;
  /** The bubble's four corners: iOS lifts it in them. */
  corners: r<BubbleView["corners"]>;
};

/**
 * The iOS long-press menu (ui.md 3.3): the kit's context menu on the bubble.
 * The items are the reactions as a palette, then the actions the chat allows,
 * then a "Memories" section with the message's memories; a message with
 * nothing to offer is the bubble alone.
 */
export function MessageMenuView(props: r<MessageMenuViewProps>) {
  const { menu } = props;
  const reactions = contextReactions(menu);
  return (
    <ContextMenu
      id={props.id}
      items={contextItems(menu)}
      sections={contextSections(menu)}
      {...(reactions === undefined ? {} : { reactions })}
      onSelect={(key: string) => selectContext(menu, key)}
      preview={props.preview}
      corners={props.corners}
      // The message's reactions go up with it, and the menu stays above the composer (iOS, AD5-9, AD5-11).
      attached={reactionsViewId(props.id)}
      clearOf={COMPOSER_DOCK_ID}
    >
      {props.children}
    </ContextMenu>
  );
}
