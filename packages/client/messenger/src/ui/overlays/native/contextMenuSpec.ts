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
import { disabledKeys } from "./menuItems";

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
 * The shadowless module draws one flat list (its Swift takes a title, a
 * symbol and the destructive role per action), so the reactions and the
 * sections' items become actions in the order the system menu shows them. A
 * reaction's key is `react:` and its emoji (`react:remove` takes it back);
 * the keys of items and sections are the caller's own, one set across both.
 */
const REACT = "react:";
const REMOVE = `${REACT}remove`;

function itemAction(item: r<ContextItem>): ContextAction {
  return {
    key: item.key,
    // A flat action has one line: the second line follows the first.
    title:
      item.detail === undefined ? item.label : `${item.label} · ${item.detail}`,
    ...(item.icon === undefined ? {} : { systemImage: ICONS[item.icon].ios }),
    destructive: item.tone === "destructive",
  };
}

function reactionActions(reactions: r<ContextReactions>): ContextAction[] {
  return [
    ...reactions.options.map((option: r<ReactionOption>): ContextAction => ({
      key: `${REACT}${option.emoji}`,
      title: `${option.emoji} ${option.label}`,
      ...(option.picked === true ? { systemImage: ICONS.check.ios } : {}),
      destructive: false,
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
      section.items.map((item: r<ContextItem>) => itemAction(item)),
    ),
  ];
}

/** Does what choosing a module action asks: a reaction, taking it back, or an item (a disabled one is ignored). */
export function chooseAction(offer: r<ContextOffer>, key: string): void {
  const { reactions } = offer;
  if (reactions !== undefined && key.startsWith(REACT)) {
    if (key === REMOVE) reactions.remove?.onPress();
    else reactions.onReact(key.slice(REACT.length));
    return;
  }
  const blocked = disabledKeys([
    ...offer.items,
    ...(offer.sections ?? []).flatMap((section: r<ContextSection>) => [
      ...section.items,
    ]),
  ]);
  if (!blocked.has(key)) offer.onSelect(key);
}
