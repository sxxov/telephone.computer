import { Button } from "../controls/Button";
import type { IconName } from "../icons";
import { Stack } from "../primitives/Stack";
import type { ActionTone } from "../primitives/vocabulary";

/** One action under a profile: its glyph and its word. */
export type ActionTile = {
  key: string;
  label: string;
  icon: IconName;
  tone?: ActionTone;
  onPress: () => void;
  disabled?: boolean;
};

export type ActionTilesProps = { actions: readonly ActionTile[] };

/** A profile's actions as buttons in a row under its photo (§0 R-13). Stub: kit buttons; UL-17 draws the tiles. */
export function ActionTiles(props: r<ActionTilesProps>) {
  return (
    <Stack direction="horizontal" gap="item" justify="center">
      {props.actions.map((action: r<ActionTile>) => (
        <Button
          key={action.key}
          label={action.label}
          icon={action.icon}
          onPress={action.onPress}
          size="small"
          {...(action.tone === undefined ? {} : { tone: action.tone })}
          {...(action.disabled === undefined
            ? {}
            : { disabled: action.disabled })}
        />
      ))}
    </Stack>
  );
}
