import { isSelected, type Selection } from "../groups/selection";

/** A Space, its name and the chats it shares; null while its selection is unread. */
export type SpaceChats = {
  readonly name: string;
  readonly selection: r<Selection> | null;
};

/**
 * The name of the Space a chat is in: the first Space whose selection holds
 * it. A chat in no Space, or in a Space whose selection is not read, has none.
 */
export function spaceNameOf(
  chatKey: string,
  spaces: readonly r<SpaceChats>[],
): string | null {
  for (const space of spaces)
    if (space.selection !== null && isSelected(space.selection, chatKey))
      return space.name;
  return null;
}
