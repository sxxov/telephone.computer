import { Column, Text as ComposeText } from "@expo/ui/jetpack-compose";
import {
  background,
  clip,
  fillMaxWidth,
  padding,
  Shapes,
} from "@expo/ui/jetpack-compose/modifiers";
import { Section, Text, VStack } from "@expo/ui/swift-ui";
import {
  foregroundStyle,
  headerProminence,
  listRowBackground,
} from "@expo/ui/swift-ui/modifiers";
import {
  Children,
  isValidElement,
  useContext,
  useLayoutEffect,
  useState,
  type ReactElement,
  type ReactNode,
} from "react";
import type { ColorValue } from "react-native";
import { tieEnd } from "../../../lib/tie";
import { androidColor } from "../../primitives/nativeModifiers";
import { GROUP_LABEL } from "../../theme/expressive";
import { composeCorners, segmentRadii } from "../../theme/radius";
import type { Theme } from "../../theme/theme";
import { nativeFont } from "../../theme/typeStyles";
import { useTheme } from "../../theme/useTheme";
import { FieldLineContext, fieldLineOf, type FieldLine } from "./fieldLine";
import { LeadingColumnContext, leadingColumnOf } from "./leadingColumn";
import {
  FormInsertsContext,
  InsertedItem,
  useEntering,
  useInsertAnimation,
} from "./insertMotion";
import { useFormSurface } from "./level";

export type FormSectionProps = {
  title?: string;
  /** A caption under the rows, in the quiet colour. */
  footer?: string;
  /**
   * The rows are text fields (`TextField`, `PhoneNumberField`,
   * `AddressField`): each is a filled segment of the group on Android, as a
   * row is, and a form row on iOS, so the group draws them as it draws rows
   * (AD0-71); the flag says what the group holds.
   */
  fields?: boolean;
  /** Rows: `FormRow`, `FormToggle`, `FormField` and `FormCustom` elements, or arrays of them. */
  children: ReactNode;
};

/**
 * A row's place in its group: a segment raised on the page, its corners by
 * its place, fields included (AD0-71: one surface and one radius family, the
 * field filled on its segment, never an outlined box on the page).
 */
function segmentModifiers(
  theme: r<Theme>,
  segment: r<{ index: number; count: number }>,
  fill: r<ColorValue>,
) {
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

/** The colour of a field's line: red when it says what is wrong, else the secondary tone. */
function lineColor(theme: r<Theme>, line: r<FieldLine>): ColorValue {
  return line.error
    ? theme.color.status.destructive
    : theme.color.text.secondary;
}

/**
 * Android: a group's caption line under its rows: a field's line 4 dp under it (M3's supporting text), a footer 8 dp.
 * Its last two words are tied, so a note never ends on one word alone (AD3-3), as on iOS.
 */
function AndroidCaption(
  props: r<{ text: string; color: ColorValue; gap: number }>,
) {
  const theme = useTheme();
  return (
    <Column
      modifiers={[padding(theme.spacing[4], props.gap, theme.spacing[4], 0)]}
    >
      <ComposeText
        color={androidColor(props.color)}
        style={nativeFont("caption", "android")}
      >
        {tieEnd(props.text)}
      </ComposeText>
    </Column>
  );
}

/** Android: the item's own key, which a row element carries and which the section's list keeps it by. */
function itemKey(row: r<ReactNode>, index: number): string {
  return isValidElement(row) && row.key !== null ? row.key : String(index);
}

/** Android: the group's header, 24 dp above it with its title 8 dp above the rows (M3 Expressive). */
function AndroidHeader(props: r<{ title: string | undefined }>) {
  const theme = useTheme();
  return (
    <Column
      modifiers={[
        padding(
          theme.spacing[4],
          GROUP_LABEL.top,
          theme.spacing[4],
          props.title === undefined ? 0 : GROUP_LABEL.gap,
        ),
      ]}
    >
      {props.title !== undefined && (
        <ComposeText
          color={androidColor(theme.color.text.secondary)}
          style={nativeFont("sectionHeader", "android")}
        >
          {props.title}
        </ComposeText>
      )}
    </Column>
  );
}

function AndroidSection(
  props: r<FormSectionProps & { line: FieldLine | null }>,
) {
  const theme = useTheme();
  // The segments are raised on the form's page (§0 R-1): Google's Settings look.
  const { raised: segment } = useFormSurface();
  const inserts = useContext(FormInsertsContext);
  const [late] = useState(() => inserts.settled());
  const rows = Children.toArray(props.children);
  const keys = [
    "header",
    ...rows.map(itemKey),
    ...(props.line === null ? [] : ["line"]),
    ...(props.footer === undefined ? [] : ["footer"]),
  ];
  const entering = useEntering(keys, late);
  useLayoutEffect(inserts.seen, [inserts]);
  // An item that arrives while the form is on screen opens on the insert transition (`insertMotion`); the others draw at once.
  const item = (key: string, drawn: () => ReactElement) =>
    entering(key) ? <InsertedItem key={key}>{drawn()}</InsertedItem> : drawn();
  return (
    <>
      {item("header", () => (
        <AndroidHeader key="header" title={props.title} />
      ))}
      {rows.map((row: r<ReactNode>, index: number) =>
        item(itemKey(row, index), () => (
          <Column
            key={itemKey(row, index)}
            modifiers={segmentModifiers(
              theme,
              { index, count: rows.length },
              segment,
            )}
          >
            {row}
          </Column>
        )),
      )}
      {props.line !== null &&
        item("line", () => (
          <AndroidCaption
            key="line"
            text={props.line?.text ?? ""}
            color={lineColor(theme, props.line as r<FieldLine>)}
            gap={theme.spacing[1]}
          />
        ))}
      {props.footer !== undefined &&
        item("footer", () => (
          <AndroidCaption
            key="footer"
            text={props.footer ?? ""}
            color={theme.color.text.secondary}
            gap={GROUP_LABEL.gap}
          />
        ))}
    </>
  );
}

/** iOS: the section's footer: a field's line (in red when it says what is wrong) over the group's own note. */
function iosFooter(
  theme: r<Theme>,
  footer: string | undefined,
  line: r<FieldLine> | null,
): ReactNode {
  if (line === null)
    return footer === undefined ? undefined : <Text>{tieEnd(footer)}</Text>;
  return (
    <VStack alignment="leading" spacing={theme.layout.item}>
      <Text modifiers={[foregroundStyle(lineColor(theme, line))]}>
        {tieEnd(line.text)}
      </Text>
      {footer === undefined ? null : <Text>{tieEnd(footer)}</Text>}
    </VStack>
  );
}

/**
 * iOS: the group as SwiftUI's `Section`. Its rows arriving animate on the insert spring (the animated value is its row count,
 * which changes in the commit that inserts them); a section that itself arrives while the form is on screen is drawn in the
 * commit that also raises the form's epoch, which the form's list animates on (`insertMotion`).
 */
function IosSection(
  props: r<{
    section: FormSectionProps;
    raised: ColorValue;
    footer: ReactNode;
  }>,
) {
  const inserts = useContext(FormInsertsContext);
  const [entered, setEntered] = useState(() => !inserts.settled());
  useLayoutEffect(() => {
    inserts.seen();
    if (entered) return;
    inserts.announce();
    setEntered(true);
  }, [entered, inserts]);
  const { title, children } = props.section;
  const rows = useInsertAnimation(Children.toArray(children).length);
  if (!entered) return null;
  return (
    <Section
      modifiers={[
        listRowBackground(props.raised),
        // The header in sentence case at the section header's weight, never small capitals (ui.md 6.8), as `ListSection` draws it.
        ...(title === undefined ? [] : [headerProminence("increased")]),
        ...rows,
      ]}
      {...(title === undefined ? {} : { title })}
      {...(props.footer === undefined ? {} : { footer: props.footer })}
    >
      {children}
    </Section>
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
  const theme = useTheme();
  const { raised } = useFormSurface();
  const line = fieldLineOf(props);
  const column = leadingColumnOf(props);
  const footer = iosFooter(theme, props.footer, line);
  return (
    <FieldLineContext value={line !== null}>
      <LeadingColumnContext value={column}>
        {theme.platform === "android" ? (
          <AndroidSection {...props} line={line} />
        ) : (
          <IosSection section={props} raised={raised} footer={footer} />
        )}
      </LeadingColumnContext>
    </FieldLineContext>
  );
}
