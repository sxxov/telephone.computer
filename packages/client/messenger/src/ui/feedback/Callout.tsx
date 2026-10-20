import { useEffect, useRef } from "react";
import { AccessibilityInfo, View } from "react-native";
import { Icon as Glyph } from "../components/Icon";
import { Button } from "../controls/Button";
import type { IconName } from "../icons";
import { Surface } from "../primitives/Surface";
import { Text } from "../primitives/Text";
import type { Action, Layout } from "../primitives/vocabulary";
import { marks } from "../theme/marks";
import type { TokenName } from "../theme/theme";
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
  media?: CalloutMedia;
  layout?: Layout;
};

/** Each tone's glyph and its colour. Warning takes the amber of a status that waits. */
const TONES: Record<CalloutTone, { icon?: IconName; ink: TokenName }> = {
  default: { ink: "mutedForeground" },
  info: { icon: "info", ink: "foreground" },
  warning: { icon: "warning", ink: "offline" },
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

/**
 * An explanation set apart from the page (§0 R-10): one shape for every
 * notice, banner and hint, on both platforms. A raised surface (lighter than
 * the page, R-1) with the tone's glyph, a title, the words, a picture that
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
  return (
    <Surface
      level="raised"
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
          <Glyph
            name={icon}
            size={theme.size.icon.row.glyph}
            color={tone.ink}
          />
        )}
        <View style={{ flex: 1, gap: roles.gap, alignItems: "flex-start" }}>
          <Words {...props} spoken={spoken} />
          {props.media === undefined ? null : (
            <CalloutPicture media={props.media} />
          )}
          {props.action === undefined ? null : (
            <Button
              label={props.action.label}
              onPress={props.action.onPress}
              emphasis="tertiary"
              size="small"
              layout={{ align: "start" }}
              {...(props.action.icon === undefined
                ? {}
                : { icon: props.action.icon })}
              {...(props.action.disabled === undefined
                ? {}
                : { disabled: props.action.disabled })}
              {...(props.action.busy === undefined
                ? {}
                : { busy: props.action.busy })}
              {...(props.action.accessibilityLabel === undefined
                ? {}
                : { accessibilityLabel: props.action.accessibilityLabel })}
            />
          )}
        </View>
      </View>
    </Surface>
  );
}
