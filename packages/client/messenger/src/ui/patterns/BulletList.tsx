import { Stack } from "../primitives/Stack";
import { Text } from "../primitives/Text";

export type BulletListProps = { items: readonly string[] };

/** A short list of points: a plan's features. Stub: bulleted lines; UL-17 owns it. */
export function BulletList(props: r<BulletListProps>) {
  return (
    <Stack gap="none">
      {props.items.map((item: string) => (
        <Text key={item} textStyle="supporting">
          {`• ${item}`}
        </Text>
      ))}
    </Stack>
  );
}
