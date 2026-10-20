import { Button } from "../controls/Button";
import { Spinner } from "../feedback/Spinner";
import type { IconName } from "../icons";
import { Icon } from "../primitives/Icon";
import { Stack } from "../primitives/Stack";
import { Text } from "../primitives/Text";
import type { Action } from "../primitives/vocabulary";

export type EmptyStateProps = {
  /** `empty` (the default): nothing here yet; `loading`: the first read; `failed`: it could not be read. */
  state?: "empty" | "loading" | "failed";
  icon?: IconName;
  title: string;
  body?: string;
  /** What to do about it: start something, or try again. */
  action?: Action;
};

/** A whole page's or list's "nothing here". Stub: the parts in a column; UL-12 owns the look. */
export function EmptyState(props: r<EmptyStateProps>) {
  if (props.state === "loading")
    return <Spinner size="large" label={props.title} />;
  return (
    <Stack gap="item" align="center" padding="section">
      {props.icon === undefined ? null : (
        <Icon name={props.icon} size="hero" tone="secondary" />
      )}
      <Text textStyle="heading" align="center" heading>
        {props.title}
      </Text>
      {props.body === undefined ? null : (
        <Text textStyle="body" tone="secondary" align="center">
          {props.body}
        </Text>
      )}
      {props.action === undefined ? null : (
        <Button
          label={props.action.label}
          onPress={props.action.onPress}
          {...(props.action.icon === undefined
            ? {}
            : { icon: props.action.icon })}
          {...(props.action.disabled === undefined
            ? {}
            : { disabled: props.action.disabled })}
          {...(props.action.busy === undefined
            ? {}
            : { busy: props.action.busy })}
        />
      )}
    </Stack>
  );
}
