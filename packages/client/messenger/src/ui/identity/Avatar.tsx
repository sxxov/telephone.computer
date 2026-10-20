import type { SourceNetwork } from "@common/contracts/source";
import { Avatar as Monogram } from "../components/Avatar";
import { Icon } from "../primitives/Icon";
import { Stack } from "../primitives/Stack";
import { Touchable } from "../primitives/Touchable";
import { useTheme } from "../theme/useTheme";

/** Where an avatar is drawn: a chat row, a list of people, beside text, a profile header, the picked strip. */
export type AvatarSize = "chatRow" | "list" | "inline" | "header" | "strip";

export type AvatarProps = {
  name: string;
  size: AvatarSize;
  /** What picks the monogram's look when two names match: the chat's or the person's id. */
  seed?: string;
  /** The photo's file; the monogram until it is there. */
  photo?: string;
  /** The network the person or chat is on, at the avatar's corner. */
  badge?: SourceNetwork;
  /** Draws a remove mark at the corner; a screen reader says "Remove" and the name. */
  onRemove?: () => void;
  /** Draws the (+) at the corner: the photo can be set (R3-47). */
  addBadge?: boolean;
  /** Set when the avatar is the only name on screen. */
  accessibilityLabel?: string;
};

const NOTHING = () => undefined;

/**
 * A person's or a chat's photo or monogram at a size role. Stub: today's
 * avatar with the marks beside it; UL-15 puts them at the corner and takes
 * the ring from the surface it sits on.
 */
export function Avatar(props: r<AvatarProps>) {
  const theme = useTheme();
  const avatar = (
    <Monogram
      name={props.name}
      size={theme.size.avatar[props.size]}
      {...(props.seed === undefined ? {} : { seed: props.seed })}
      {...(props.badge === undefined ? {} : { network: props.badge })}
      {...(props.photo === undefined
        ? {}
        : {
            image: {
              uri: props.photo,
              attempt: 0,
              onLoad: NOTHING,
              onError: NOTHING,
            },
          })}
      {...(props.accessibilityLabel === undefined
        ? {}
        : { label: props.accessibilityLabel })}
    />
  );
  if (props.onRemove === undefined && props.addBadge !== true) return avatar;
  return (
    <Stack direction="horizontal" align="start">
      {avatar}
      {props.addBadge === true ? <Icon name="add" size="buttonSmall" /> : null}
      {props.onRemove === undefined ? null : (
        <Touchable
          onPress={props.onRemove}
          accessibilityLabel={`Remove ${props.name}`}
        >
          <Icon name="clear" size="buttonSmall" tone="secondary" />
        </Touchable>
      )}
    </Stack>
  );
}
