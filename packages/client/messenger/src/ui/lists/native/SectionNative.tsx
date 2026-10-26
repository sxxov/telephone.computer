import { Column, Text as ComposeText } from "@expo/ui/jetpack-compose";
import {
  background,
  clip,
  fillMaxWidth,
  padding,
  Shapes,
} from "@expo/ui/jetpack-compose/modifiers";
import { Section, Text } from "@expo/ui/swift-ui";
import {
  headerProminence,
  listRowBackground,
} from "@expo/ui/swift-ui/modifiers";
import { Children, isValidElement, type ReactNode } from "react";
import type { ColorValue } from "react-native";
import { androidColor } from "../../primitives/nativeModifiers";
import { composeCorners, segmentRadii } from "../../theme/radius";
import type { Theme } from "../../theme/theme";
import { nativeFont } from "../../theme/typeStyles";
import { useTheme } from "../../theme/useTheme";
import { useFormSurface } from "./level";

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

/** A row's place in its group: a field keeps the page, a row is a segment raised on it, its corners by its place. */
function segmentModifiers(
  theme: r<Theme>,
  fields: boolean,
  segment: r<{ index: number; count: number }>,
  fill: r<ColorValue>,
) {
  if (fields)
    return [fillMaxWidth(), padding(0, theme.spacing[1], 0, theme.spacing[1])];
  return [
    fillMaxWidth(),
    // M3's segmentedShapes: large outside the group, extra small between segments.
    clip(
      Shapes.RoundedCorner(
        composeCorners(
          segmentRadii(
            segment,
            theme.radius.segmentOuter,
            theme.radius.segmentInner,
          ),
        ),
      ),
    ),
    background(fill),
  ];
}

function AndroidSection(props: r<FormSectionProps>) {
  const theme = useTheme();
  const { color } = theme;
  // The segments are raised on the form's page (§0 R-1): Google's Settings look.
  const { raised: segment } = useFormSurface();
  const rows = Children.toArray(props.children);
  return (
    <>
      {/* M3 Expressive: 24 dp between groups; a header sits 16 dp in, 8 dp above its group. */}
      <Column
        key="header"
        modifiers={[
          padding(
            theme.spacing[4],
            theme.layout.section - theme.layout.segmentGap * 2,
            theme.spacing[4],
            props.title === undefined
              ? 0
              : theme.spacing[2] - theme.layout.segmentGap,
          ),
        ]}
      >
        {props.title !== undefined && (
          <ComposeText
            color={androidColor(color.text.secondary)}
            style={nativeFont("sectionHeader", "android")}
          >
            {props.title}
          </ComposeText>
        )}
      </Column>
      {rows.map((row: r<ReactNode>, index: number) => (
        <Column
          key={isValidElement(row) && row.key !== null ? row.key : index}
          modifiers={segmentModifiers(
            theme,
            props.fields === true,
            { index, count: rows.length },
            segment,
          )}
        >
          {row}
        </Column>
      ))}
      {props.footer !== undefined && (
        <Column
          key="footer"
          modifiers={[
            padding(
              theme.spacing[4],
              theme.spacing[2] - theme.layout.segmentGap,
              theme.spacing[4],
              0,
            ),
          ]}
        >
          <ComposeText
            color={androidColor(color.text.secondary)}
            style={nativeFont("caption", "android")}
          >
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
 * on Android. Its rows are raised on the form's page (§0 R-1) in a pure grey
 * (§0 R-2): on iOS the section gives every row the ladder's raised fill in
 * place of the system's tinted cell colour, and its header the increased
 * prominence, so it reads as `ListSection`'s header does.
 */
export function FormSection(props: r<FormSectionProps>) {
  const android = useTheme().platform === "android";
  const { raised } = useFormSurface();
  if (android) return <AndroidSection {...props} />;
  return (
    <Section
      modifiers={[
        listRowBackground(raised),
        // The header in sentence case at the section header's weight, never small capitals (ui.md 6.8), as `ListSection` draws it.
        ...(props.title === undefined ? [] : [headerProminence("increased")]),
      ]}
      {...(props.title === undefined ? {} : { title: props.title })}
      {...(props.footer === undefined
        ? {}
        : { footer: <Text>{props.footer}</Text> })}
    >
      {props.children}
    </Section>
  );
}
