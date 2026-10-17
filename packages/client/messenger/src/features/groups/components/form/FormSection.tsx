import { Column, Text as ComposeText } from "@expo/ui/jetpack-compose";
import {
  background,
  clip,
  fillMaxWidth,
  padding,
  Shapes,
} from "@expo/ui/jetpack-compose/modifiers";
import { Section, Text } from "@expo/ui/swift-ui";
import { Children, isValidElement, type ReactNode } from "react";
import { androidColor } from "../../../../ui/components/nativeModifiers";
import { useTheme } from "../../../../ui/theme/useTheme";

export type FormSectionProps = {
  title?: string;
  /** A caption under the rows, in the quiet colour. */
  footer?: string;
  /**
   * The rows are text fields (`FormTextField`, a picker that looks like one).
   * Android draws Material's outlined fields on the page itself, so the section
   * has no card around them; iOS rows are a form's own and need no telling.
   */
  fields?: boolean;
  /** Rows: `FormRow`, `FormToggle`, `FormField` and `FormCustom` elements, or arrays of them. */
  children: ReactNode;
};

/** The corner of a Material list segment that meets its neighbour. */
const INNER_RADIUS = 4;

/**
 * The corners of the segment at `index` of `count`: the outer corners of the
 * first and last segments are large, and the corners between neighbours small.
 */
function segmentCorners(index: number, count: number, outer: number) {
  const first = index === 0;
  const last = index === count - 1;
  return {
    topStart: first ? outer : INNER_RADIUS,
    topEnd: first ? outer : INNER_RADIUS,
    bottomStart: last ? outer : INNER_RADIUS,
    bottomEnd: last ? outer : INNER_RADIUS,
  };
}

function AndroidSection(props: r<FormSectionProps>) {
  const theme = useTheme();
  const { tokens } = theme;
  const rows = Children.toArray(props.children);
  return (
    <>
      {props.title !== undefined && (
        <Column
          key="header"
          modifiers={[
            padding(
              theme.space.lg,
              theme.space.lg,
              theme.space.lg,
              theme.space.xs,
            ),
          ]}
        >
          <ComposeText
            color={androidColor(tokens.mutedForeground)}
            style={{ typography: "titleSmall" }}
          >
            {props.title}
          </ComposeText>
        </Column>
      )}
      {rows.map((row: r<ReactNode>, index: number) => (
        <Column
          key={isValidElement(row) && row.key !== null ? row.key : index}
          modifiers={
            props.fields === true
              ? [fillMaxWidth(), padding(0, theme.space.xs, 0, theme.space.xs)]
              : [
                  fillMaxWidth(),
                  clip(
                    Shapes.RoundedCorner(
                      segmentCorners(index, rows.length, theme.radius.card),
                    ),
                  ),
                  background(tokens.card),
                ]
          }
        >
          {row}
        </Column>
      ))}
      {props.footer !== undefined && (
        <Column
          key="footer"
          modifiers={[
            padding(theme.space.lg, theme.space.xs, theme.space.lg, 0),
          ]}
        >
          <ComposeText color={androidColor(tokens.mutedForeground)}>
            {props.footer}
          </ComposeText>
        </Column>
      )}
    </>
  );
}

/**
 * A group of rows in a native form: SwiftUI's `Section` (inset grouped, with
 * its own header and footer) on iOS, a titled segmented list of Material 3 rows
 * on Android.
 */
export function FormSection(props: r<FormSectionProps>) {
  if (useTheme().platform === "android") return <AndroidSection {...props} />;
  return (
    <Section
      {...(props.title === undefined ? {} : { title: props.title })}
      {...(props.footer === undefined
        ? {}
        : { footer: <Text>{props.footer}</Text> })}
    >
      {props.children}
    </Section>
  );
}
