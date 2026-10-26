import type { ContextAction } from "../../../../modules/context-preview/types";
import { ICONS } from "../../icons";
import type { MenuItem } from "../../primitives/vocabulary";
import type {
  ContextItem,
  ContextOffer,
  ContextReactions,
  ContextSection,
  ReactionOption,
} from "./contextMenuTypes";

/** Whether there is nothing to offer: the content is then drawn alone. */
export function offersNothing(offer: r<ContextOffer>): boolean {
  return (
    offer.items.length === 0 &&
    (offer.reactions === undefined || offer.reactions.options.length === 0) &&
    (offer.sections ?? []).every(
      (section: r<ContextSection>) => section.items.length === 0,
    )
  );
}

/**
 * The shadowless module draws one list of actions, so the reactions and the
 * sections' items become actions in the order the system menu shows them. A
 * reaction's key is `react:` and its emoji (`react:remove` takes it back); the
 * keys of items and sections are the caller's own, one set across both. A
 * group of items, and each section, is an inline section of the module's menu
 * (a section under its title, an item with its second line); the reactions
 * are plain actions, the picked one checked, until the module draws a palette.
 */
const REACT = "react:";
const REMOVE = `${REACT}remove`;

/** The group a section's items share, apart from the caller's own group names. */
const SECTION = "section:";

function itemAction(
  item: r<ContextItem>,
  section?: r<ContextSection>,
): ContextAction {
  return {
    key: item.key,
    title: item.label,
    ...(item.icon === undefined ? {} : { systemImage: ICONS[item.icon].ios }),
    destructive: item.tone === "destructive",
    ...(item.disabled === true ? { disabled: true } : {}),
    ...(item.selected === true ? { picked: true } : {}),
    ...(item.detail === undefined ? {} : { detail: item.detail }),
    ...(section === undefined
      ? item.group === undefined
        ? {}
        : { group: item.group }
      : { group: `${SECTION}${section.key}`, groupTitle: section.title }),
  };
}

function reactionActions(reactions: r<ContextReactions>): ContextAction[] {
  return [
    ...reactions.options.map((option: r<ReactionOption>): ContextAction => ({
      key: `${REACT}${option.emoji}`,
      title: `${option.emoji} ${option.label}`,
      destructive: false,
      ...(option.picked === true ? { picked: true } : {}),
    })),
    ...(reactions.remove === undefined
      ? []
      : [
          {
            key: REMOVE,
            title: reactions.remove.label,
            systemImage: ICONS.close.ios,
            destructive: false,
          },
        ]),
  ];
}

/** The offer as the module's actions: reactions, remove, items, then each section's items. */
export function previewActions(offer: r<ContextOffer>): ContextAction[] {
  return [
    ...(offer.reactions === undefined ? [] : reactionActions(offer.reactions)),
    ...offer.items.map((item: r<MenuItem>) => itemAction(item)),
    ...(offer.sections ?? []).flatMap((section: r<ContextSection>) =>
      section.items.map((item: r<ContextItem>) => itemAction(item, section)),
    ),
  ];
}

/** Does what choosing a module action asks: a reaction, taking it back, or an item (the module reports no disabled one). */
export function chooseAction(offer: r<ContextOffer>, key: string): void {
  const { reactions } = offer;
  if (reactions !== undefined && key.startsWith(REACT)) {
    if (key === REMOVE) reactions.remove?.onPress();
    else reactions.onReact(key.slice(REACT.length));
    return;
  }
  offer.onSelect(key);
}
