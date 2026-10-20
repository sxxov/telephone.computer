import type { IconName } from "../icons";
import { IconTile } from "../identity/IconTile";
import { SelectionMark } from "../lists/SelectionMark";
import { Stack } from "../primitives/Stack";
import { Surface } from "../primitives/Surface";
import { Text } from "../primitives/Text";
import { Touchable } from "../primitives/Touchable";
import { BulletList } from "./BulletList";

export type ChoiceCardProps = {
  title: string;
  icon?: IconName;
  /** The price as the store words it: "RM 9.90 a month". */
  price?: string;
  bullets?: readonly string[];
  selected: boolean;
  onPress: () => void;
  disabled?: boolean;
};

/** A selectable card with a radio: a plan to choose (R3-50, R3-54). Stub: the parts on a raised card; UL-17 owns it. */
export function ChoiceCard(props: r<ChoiceCardProps>) {
  return (
    <Touchable
      onPress={props.onPress}
      accessibilityRole="radio"
      checked={props.selected}
      {...(props.disabled === undefined ? {} : { disabled: props.disabled })}
      accessibilityLabel={
        props.price === undefined
          ? props.title
          : `${props.title}, ${props.price}`
      }
    >
      <Surface level="raised" padding="item">
        <Stack direction="horizontal" gap="item" align="start">
          {props.icon === undefined ? null : (
            <IconTile icon={props.icon} size="row" />
          )}
          <Stack gap="item" layout={{ flex: "fill" }}>
            <Text textStyle="rowTitle" strong>
              {props.title}
            </Text>
            {props.price === undefined ? null : (
              <Text textStyle="supporting" tone="secondary">
                {props.price}
              </Text>
            )}
            {props.bullets === undefined ? null : (
              <BulletList items={props.bullets} />
            )}
          </Stack>
          <SelectionMark kind="single" selected={props.selected} />
        </Stack>
      </Surface>
    </Touchable>
  );
}
