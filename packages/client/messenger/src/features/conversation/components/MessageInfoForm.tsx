import {
  Host as ComposeHost,
  LazyColumn,
  ListItem,
  Text as ComposeText,
} from "@expo/ui/jetpack-compose";
import { padding } from "@expo/ui/jetpack-compose/modifiers";
import {
  Form,
  Host as SwiftHost,
  LabeledContent,
  Section,
  Text,
} from "@expo/ui/swift-ui";
import { androidColor } from "../../../ui/components/nativeModifiers";
import { useTheme } from "../../../ui/theme/useTheme";
import type { ReceiptRow } from "../message-info";

/** One list of a message's info: a title, the people in it, and how many it leaves out. */
export type InfoSection = {
  readonly title: string;
  readonly rows: readonly ReceiptRow[];
  readonly more: number;
};

/** What a section says of the people it leaves out. */
function moreText(more: number): string {
  return `and ${String(more)} more`;
}

/** iOS: the system's grouped form, one titled section per list, each person a labelled row with the time at its end. */
function IosForm(props: r<{ sections: readonly InfoSection[] }>) {
  const theme = useTheme();
  return (
    <SwiftHost
      colorScheme={theme.scheme}
      seedColor={theme.seed}
      useViewportSizeMeasurement
      style={{ flex: 1 }}
    >
      <Form>
        {props.sections.map((section: r<InfoSection>) => (
          <Section
            key={section.title}
            title={section.title}
            {...(section.more > 0
              ? { footer: <Text>{moreText(section.more)}</Text> }
              : {})}
          >
            {section.rows.map((row: r<ReceiptRow>) => (
              <LabeledContent key={row.userId} label={row.name}>
                <Text>{row.time}</Text>
              </LabeledContent>
            ))}
          </Section>
        ))}
      </Form>
    </SwiftHost>
  );
}

/** Android: Material 3 list items under a title for each list: the name, and the time at the end. */
function AndroidList(props: r<{ sections: readonly InfoSection[] }>) {
  const theme = useTheme();
  const { tokens } = theme;
  const colors = {
    containerColor: androidColor(tokens.background),
    contentColor: androidColor(tokens.foreground),
    trailingContentColor: androidColor(tokens.mutedForeground),
    supportingContentColor: androidColor(tokens.mutedForeground),
  };
  return (
    <ComposeHost
      colorScheme={theme.scheme}
      seedColor={theme.seed}
      style={{ flex: 1 }}
    >
      <LazyColumn>
        {props.sections.flatMap((section: r<InfoSection>) => [
          <ComposeText
            key={`${section.title}:title`}
            color={androidColor(tokens.primary)}
            style={{ typography: "titleSmall" }}
            modifiers={[padding(16, 16, 16, 8)]}
          >
            {section.title}
          </ComposeText>,
          ...section.rows.map((row: r<ReceiptRow>) => (
            <ListItem key={`${section.title}:${row.userId}`} colors={colors}>
              <ListItem.HeadlineContent>
                <ComposeText>{row.name}</ComposeText>
              </ListItem.HeadlineContent>
              <ListItem.TrailingContent>
                <ComposeText>{row.time}</ComposeText>
              </ListItem.TrailingContent>
            </ListItem>
          )),
          ...(section.more > 0
            ? [
                <ListItem key={`${section.title}:more`} colors={colors}>
                  <ListItem.SupportingContent>
                    <ComposeText>{moreText(section.more)}</ComposeText>
                  </ListItem.SupportingContent>
                </ListItem>,
              ]
            : []),
        ])}
      </LazyColumn>
    </ComposeHost>
  );
}

/**
 * A message's receipts as the platform's own form (M14, C132): the grouped
 * `Form` on iOS, list items on Android. Each list is a titled section; a list
 * with nobody in it, and nobody left out, is not drawn.
 */
export function MessageInfoForm(
  props: r<{ sections: readonly InfoSection[] }>,
) {
  const theme = useTheme();
  const shown = props.sections.filter(
    (section: r<InfoSection>) => section.rows.length > 0 || section.more > 0,
  );
  return theme.platform === "ios" ? (
    <IosForm sections={shown} />
  ) : (
    <AndroidList sections={shown} />
  );
}
