import {
  Icon as ComposeIcon,
  ListItem,
  RNHostView,
  Text as ComposeText,
} from "@expo/ui/jetpack-compose";
import { clickable, semantics } from "@expo/ui/jetpack-compose/modifiers";
import type { ReactElement } from "react";
import { androidColor } from "../components/nativeModifiers";
import { useNativeSymbol } from "../symbols";
import { useTheme } from "../theme/useTheme";
import { FormRow } from "./FormRow";

export type FormNavRowProps = {
  title: string;
  /** Lines under the title, in the quiet colour; a line break starts a new line. */
  subtitle?: string;
  /** A React Native view before the text, such as an icon tile or an avatar; the form hosts it. */
  leading?: ReactElement;
  /** The title in the action colour: a row that does something rather than describes it. */
  tint?: boolean;
  onPress: () => void;
  /** What a screen reader says; by default the title and the subtitle. */
  accessibilityLabel?: string;
};

/** M3's trailing icon: 24 dp, in onSurfaceVariant. */
const CHEVRON = 24;

function AndroidNavRow(props: r<FormNavRowProps>) {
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
 * A row of a native form that opens another page, with its chevron on both
 * platforms: the system's disclosure indicator on iOS (`FormRow chevron`), and
 * M3's trailing chevron on a list item on Android (ui.md 1.10), where
 * `FormRow` draws none. The owner asked for ">" on the rows that open a plan
 * (C137). Folded from the groups feature (DR-08).
 * @deprecated Use `FormRow` with a `chevron` trailing. Kept for the features that import it until their screen card moves them (UL-30).
 */
export function FormNavRow(props: r<FormNavRowProps>) {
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
