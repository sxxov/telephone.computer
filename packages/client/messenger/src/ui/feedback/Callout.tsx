import { Image } from "react-native";
import { Button } from "../controls/Button";
import type { IconName } from "../icons";
import { Icon } from "../primitives/Icon";
import { Stack } from "../primitives/Stack";
import { Surface } from "../primitives/Surface";
import { Text } from "../primitives/Text";
import type { Action, Layout } from "../primitives/vocabulary";

/** What the callout says: an explanation (`default`), a tip (`info`), a caution (`warning`), or a loss (`destructive`). */
type CalloutTone = "default" | "info" | "warning" | "destructive";

/** A picture that shows what the words explain: a demo of the next step (R3-06). */
type CalloutMedia = {
  /** A bundled picture (`require(…)`) or a file. */
  source: number | { uri: string };
  accessibilityLabel: string;
};

export type CalloutProps = {
  tone?: CalloutTone;
  icon?: IconName;
  title?: string;
  body: string;
  action?: Action;
  media?: CalloutMedia;
  layout?: Layout;
};

/**
 * An explanation set apart from the page (§0 R-10): one shape for every
 * notice, banner and hint. Stub: a raised surface with the parts; UL-15
 * draws the tones and the media slot.
 */
export function Callout(props: r<CalloutProps>) {
  return (
    <Surface
      level="raised"
      padding="item"
      {...(props.layout === undefined ? {} : { layout: props.layout })}
    >
      <Stack gap="item">
        <Stack direction="horizontal" gap="item" align="start">
          {props.icon === undefined ? null : (
            <Icon
              name={props.icon}
              size="inline"
              tone={props.tone === "destructive" ? "destructive" : "default"}
            />
          )}
          <Stack layout={{ flex: "fill" }}>
            {props.title === undefined ? null : (
              <Text textStyle="body" strong>
                {props.title}
              </Text>
            )}
            <Text textStyle="supporting" tone="secondary">
              {props.body}
            </Text>
          </Stack>
        </Stack>
        {props.media === undefined ? null : (
          <Image
            source={
              typeof props.media.source === "number"
                ? props.media.source
                : { uri: props.media.source.uri }
            }
            accessibilityLabel={props.media.accessibilityLabel}
            resizeMode="contain"
          />
        )}
        {props.action === undefined ? null : (
          <Button
            label={props.action.label}
            onPress={props.action.onPress}
            emphasis="tertiary"
            size="small"
            {...(props.action.icon === undefined
              ? {}
              : { icon: props.action.icon })}
            {...(props.action.disabled === undefined
              ? {}
              : { disabled: props.action.disabled })}
          />
        )}
      </Stack>
    </Surface>
  );
}
