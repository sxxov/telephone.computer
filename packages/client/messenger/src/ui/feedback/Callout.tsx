import { useContext, useEffect, useRef } from "react";
import { AccessibilityInfo, View } from "react-native";
import { Button } from "../controls/Button";
import type { IconName } from "../icons";
import { Icon } from "../primitives/Icon";
import { Surface } from "../primitives/Surface";
import { SurfaceContext } from "../primitives/surfaceContext";
import { Text } from "../primitives/Text";
import type { IconTone } from "../primitives/tone";
import type { Action, Layout } from "../primitives/vocabulary";
import { marks } from "../theme/marks";
import { useTheme } from "../theme/useTheme";
import { CalloutPicture, type CalloutMedia } from "./media";

/** What the callout says: an explanation (`default`), a tip (`info`), a caution (`warning`), or a loss (`destructive`). */
type CalloutTone = "default" | "info" | "warning" | "destructive";

export type CalloutProps = {
  tone?: CalloutTone;
  /** The tone's own glyph when left out (none for `default`). */
  icon?: IconName;
  title?: string;
  body: string;
  action?: Action;
  /** A second quiet action beside the first, for a callout that asks a choice: "Keep paused" beside "Continue". */
  secondaryAction?: Action;
  media?: CalloutMedia;
  layout?: Layout;
};

/** Each tone's glyph and its colour. Warning takes the amber of a status that waits. */
const TONES: Record<CalloutTone, { icon?: IconName; ink: IconTone }> = {
  default: { ink: "secondary" },
  info: { icon: "info", ink: "default" },
  warning: { icon: "warning", ink: "warning" },
  destructive: { icon: "warning", ink: "destructive" },
};

/**
 * Says the callout's words when they change while it is on screen, as a live
 * region does: Android's `accessibilityLiveRegion` does it for the view;
 * iOS has none, so it is announced. The first words are read with the page.
 */
function useLiveWords(words: string): void {
  const said = useRef(words);
  useEffect(() => {
    if (said.current === words) return;
    said.current = words;
    AccessibilityInfo.announceForAccessibility(words);
  }, [words]);
}

/** The callout's words, which a screen reader hears as one element. */
function Words(props: r<CalloutProps & { spoken: string }>) {
  const destructive = props.tone === "destructive";
  return (
    <View
      accessible
      accessibilityLabel={props.spoken}
      accessibilityLiveRegion="polite"
    >
      {props.title === undefined ? null : (
        <Text
          textStyle="body"
          strong
          tone={destructive ? "destructive" : "default"}
        >
          {props.title}
        </Text>
      )}
      <Text
        textStyle="supporting"
        tone={props.title === undefined ? "default" : "secondary"}
      >
        {props.body}
      </Text>
    </View>
  );
}

/** One quiet action, in the words' column. */
function QuietButton(props: r<{ action: Action }>) {
  const { action } = props;
  return (
    <Button
      label={action.label}
      onPress={action.onPress}
      emphasis="tertiary"
      size="small"
      {...(action.icon === undefined ? {} : { icon: action.icon })}
      {...(action.disabled === undefined ? {} : { disabled: action.disabled })}
      {...(action.busy === undefined ? {} : { busy: action.busy })}
      {...(action.accessibilityLabel === undefined
        ? {}
        : { accessibilityLabel: action.accessibilityLabel })}
    />
  );
}

/**
 * The callout's actions: one, or two side by side when it asks a choice. The
 * first label starts on the words' edge and the card ends as far under the
 * labels as it starts above the words (AD0-119): on Android the row is pulled
 * back by the text buttons' own padding.
 */
function Actions(props: r<{ action?: Action; secondaryAction?: Action }>) {
  const theme = useTheme();
  const pull = marks(theme).calloutActions;
  const actions = [props.action, props.secondaryAction].filter(
    (action): action is r<Action> => action !== undefined,
  );
  if (actions.length === 0) return null;
  return (
    <View
      style={{
        flexDirection: "row",
        gap: theme.layout.item,
        marginLeft: -pull.start,
        marginBottom: -pull.bottom,
      }}
    >
      {actions.map((action: r<Action>) => (
        <QuietButton key={action.label} action={action} />
      ))}
    </View>
  );
}

/**
 * An explanation set apart from the page (§0 R-10): one shape for every
 * notice, banner and hint, on both platforms. A raised surface (lighter than
 * the page, R-1); on something already raised (Android's chat list
 * container, a card) the inset tone, so it still shows as a card. With the tone's glyph, a title, the words, a picture that
 * demonstrates them (R3-06) and one quiet action, all in the words' column.
 * A change of its words is announced (a live region).
 */
export function Callout(props: r<CalloutProps>) {
  const theme = useTheme();
  const roles = marks(theme).callout;
  const tone = TONES[props.tone ?? "default"];
  const icon = props.icon ?? tone.icon;
  const spoken =
    props.title === undefined ? props.body : `${props.title}. ${props.body}`;
  useLiveWords(spoken);
  const raised = useContext(SurfaceContext).level === "raised";
  return (
    <Surface
      level={raised ? "inset" : "raised"}
      {...(props.layout === undefined ? {} : { layout: props.layout })}
    >
      <View
        style={{
          flexDirection: "row",
          alignItems: "flex-start",
          padding: roles.padding,
          gap: roles.iconGap,
        }}
      >
        {icon === undefined ? null : (
          <Icon name={icon} size="row" tone={tone.ink} />
        )}
        <View style={{ flex: 1, gap: roles.gap, alignItems: "flex-start" }}>
          <Words {...props} spoken={spoken} />
          {props.media === undefined ? null : (
            <CalloutPicture media={props.media} />
          )}
          <Actions
            {...(props.action === undefined ? {} : { action: props.action })}
            {...(props.secondaryAction === undefined
              ? {}
              : { secondaryAction: props.secondaryAction })}
          />
        </View>
      </View>
    </Surface>
  );
}
