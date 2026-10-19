import {
  Icon as ComposeIcon,
  ListItem,
  RNHostView,
  Text as ComposeText,
} from "@expo/ui/jetpack-compose";
import { clickable, semantics } from "@expo/ui/jetpack-compose/modifiers";
import type { ReactElement } from "react";
import { androidColor } from "../../../../ui/components/nativeModifiers";
import { FormRow } from "../../../../ui/form/FormRow";
import { useNativeSymbol } from "../../../../ui/symbols";
import { useTheme } from "../../../../ui/theme/useTheme";

export type NavRowProps = {
  title: string;
  subtitle?: string;
  leading?: ReactElement;
  /** The title in the action colour: a row that does something rather than describes it. */
  tint?: boolean;
  onPress: () => void;
  /** What a screen reader says; by default the title and the subtitle. */
  accessibilityLabel?: string;
};

const CHEVRON = 24;

function AndroidNavRow(props: r<NavRowProps>) {
  const { tokens } = useTheme();
  const chevron = useNativeSymbol("forward", CHEVRON, "mutedForeground");
  return (
    <ListItem
      colors={{
        containerColor: "transparent",
        contentColor: androidColor(
          props.tint === true ? tokens.primary : tokens.foreground,
        ),
        supportingContentColor: tokens.mutedForeground,
      }}
      modifiers={[
        clickable(props.onPress),
        semantics({
          contentDescription:
            props.accessibilityLabel ??
            [props.title, props.subtitle].filter(Boolean).join(", "),
        }),
      ]}
    >
      <ListItem.HeadlineContent>
        <ComposeText>{props.title}</ComposeText>
      </ListItem.HeadlineContent>
      {props.subtitle !== undefined && (
        <ListItem.SupportingContent>
          <ComposeText>{props.subtitle}</ComposeText>
        </ListItem.SupportingContent>
      )}
      {props.leading !== undefined && (
        <ListItem.LeadingContent>
          <RNHostView matchContents>{props.leading}</RNHostView>
        </ListItem.LeadingContent>
      )}
      <ListItem.TrailingContent>
        {chevron.android === null ? null : (
          <ComposeIcon source={chevron.android} size={CHEVRON} />
        )}
      </ListItem.TrailingContent>
    </ListItem>
  );
}

/**
 * A row that opens another page, with its chevron on both platforms: the system's disclosure indicator on iOS
 * (`FormRow`), and a trailing chevron on Material's list item on Android, where the kit's rows draw none yet (the
 * owner asked for ">" on the plan rows). A candidate for the kit's list item (DR-01, DR-08).
 */
export function NavRow(props: r<NavRowProps>) {
  if (useTheme().platform === "android") return <AndroidNavRow {...props} />;
  return (
    <FormRow
      title={props.title}
      {...(props.subtitle === undefined ? {} : { subtitle: props.subtitle })}
      {...(props.leading === undefined ? {} : { leading: props.leading })}
      {...(props.tint === true ? { tone: "tint" as const } : {})}
      {...(props.accessibilityLabel === undefined
        ? {}
        : { accessibilityLabel: props.accessibilityLabel })}
      chevron
      onPress={props.onPress}
    />
  );
}
