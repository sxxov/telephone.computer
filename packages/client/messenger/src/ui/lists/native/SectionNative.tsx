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
  listRowInsets,
  listRowSeparator,
  padding as insetPadding,
  type ModifierConfig,
} from "@expo/ui/swift-ui/modifiers";
import {
  Children,
  isValidElement,
  useContext,
  useLayoutEffect,
  useRef,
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
import {
  LeadingColumnContext,
  leadingColumnOf,
  type LeadingColumn,
} from "./leadingColumn";
import {
  EnteringRow,
  FormInsertsContext,
  InsertedItem,
  useEntering,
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
  /**
   * What leads the group's rows, when the group declares it: `avatar` (a person's or a Space's picture, the list avatar's
   * width: "Invite people" is a disc of that diameter) or `glyph` (a symbol, a tile or a logo, the row tile's width).
   * A group that does not declare it is read from its rows' own `leading`, which a group of slots or item components hides.
   */
  leadingColumn?: "avatar" | "glyph";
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

/**
 * Android: a row that is closing or has closed (`Closing`'s props) is no segment of the group: the row above it takes the
 * group's bottom corners from the frame the exit starts, so the card is one rounded silhouette while the leaving row shrinks
 * under it (a closed placeholder stays in the list at no height).
 */
function isGone(row: r<ReactNode>): boolean {
  if (!isValidElement(row)) return false;
  const leaving = row.props as { gone?: boolean; closing?: boolean } | null;
  return leaving?.gone === true || leaving?.closing === true;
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
  // The segments that are drawn: the corners are by place among these (a closed placeholder stays in the list at no height).
  const drawn = rows.filter((row: r<ReactNode>) => !isGone(row));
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
              {
                index: Math.min(
                  rows.slice(0, index).filter((was) => !isGone(was)).length,
                  drawn.length - 1,
                ),
                count: drawn.length,
              },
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

/**
 * iOS: where a group of fields' header and footer start and how far the next group sits (C147-3 New A and B, T9, T4).
 * A field is a glass capsule that runs to the form's margin with its words one text inset inside it, so the group's
 * title, a field's line (help, or what is wrong) and the group's note start at that inset, on the field's own words,
 * never on the capsule's outer edge, and wrap by the same inset at the end (C147-4 New F). The system measures the gap to the next group from the end of the rows, so a
 * footer line would shrink it to half; its bottom room puts the end of the block where the end of the rows is.
 */
function fieldTextInset(theme: r<Theme>) {
  return {
    header: [
      insetPadding({ leading: theme.spacing[4], trailing: theme.spacing[4] }),
    ],
    footer: [
      insetPadding({
        leading: theme.spacing[4],
        trailing: theme.spacing[4],
        bottom: theme.spacing[4],
      }),
    ],
  };
}

/**
 * iOS: the room under a group's own note. The system measures the gap to the next group from the end of the rows, so a
 * footer sat in that gap and left the next header 24 pt below its last line where a card leaves it 32: the header floated
 * between the note and its own group (CHATSETTINGS-6). The room puts the note's end where a card's end would be (measured
 * on the Simulator: the note's last line to the header's top, 32 pt, as a card's bottom to a header's top).
 */
function footerRoom(theme: r<Theme>) {
  return [insetPadding({ bottom: theme.spacing[2] })];
}

/** iOS: the section's footer: a field's line (in red when it says what is wrong) over the group's own note. */
function iosFooter(
  theme: r<Theme>,
  footer: string | undefined,
  line: r<FieldLine> | null,
  fields: boolean,
): ReactNode {
  const inset = fields ? fieldTextInset(theme).footer : footerRoom(theme);
  if (line === null)
    return footer === undefined ? undefined : (
      <Text modifiers={inset}>{tieEnd(footer)}</Text>
    );
  return (
    <VStack alignment="leading" spacing={theme.layout.item} modifiers={inset}>
      <Text modifiers={[foregroundStyle(lineColor(theme, line))]}>
        {tieEnd(line.text)}
      </Text>
      {footer === undefined ? null : <Text>{tieEnd(footer)}</Text>}
    </VStack>
  );
}

/**
 * iOS: what a group's rows sit on. A group of rows gives every row the ladder's raised fill in place of the system's
 * tinted cell colour; a group of fields draws no plate at all (C147: each field is one glass capsule, never a capsule
 * inside a white row), so its rows are clear, take no separator, run to the group's margins and sit `gap` apart.
 */
function rowPlate(
  fields: boolean,
  raised: r<ColorValue>,
  gap: number,
): ModifierConfig[] {
  if (!fields) return [listRowBackground(raised)];
  return [
    listRowBackground("clear"),
    listRowSeparator("hidden"),
    listRowInsets({ top: gap / 2, leading: 0, bottom: gap / 2, trailing: 0 }),
  ];
}

/** What a section drew in its last commit: the keys of its rows and the rows themselves. */
type Drawn = { keys: readonly string[]; rows: readonly ReactNode[] };

/** Whether two lists of keys are the same rows in the same order. */
function sameKeys(a: readonly string[], b: readonly string[]): boolean {
  return (
    a.length === b.length && a.every((key: string, at: number) => key === b[at])
  );
}

/**
 * iOS: the group as SwiftUI's `Section`. SwiftUI's list animates what is inserted into or removed from it only when the
 * commit that changes it also changes an animated value of the form (`insertMotion`: the form's epoch, which an animation
 * modifier on the whole list takes; a modifier on the section does not reach its rows). So when the rows of a section
 * that is on screen change (rows arrive, placeholders give way to fewer rows or to a failure row) or the section itself
 * arrives, the commit that brings the change draws what was drawn before, and the commit after it, which raises the
 * epoch, draws the change: the list inserts or removes on the insert spring, keeping the rows above where they are. A
 * section there at the form's first paint, and a change before the form has settled, is drawn at once. A slot whose row
 * keeps its key (a placeholder becoming its row) is no change.
 */
function IosSection(
  props: r<{
    section: FormSectionProps;
    /** The rows' plate: the raised fill, or none for a group of fields (`rowPlate`). */
    plate: ModifierConfig[];
    /** The title's own view, for a group of fields (it starts at the fields' text inset); else the system's title. */
    header: ReactNode;
    footer: ReactNode;
  }>,
) {
  const inserts = useContext(FormInsertsContext);
  const { title, children } = props.section;
  const rows = Children.toArray(children);
  const keys = rows.map(itemKey);
  const drawn = useRef<Drawn | null>(null);
  const [, redraw] = useState(0);
  // The rows that arrived in view: each stays wrapped for its life (`EnteringRow`), so it is never mounted again.
  const entered = useRef(new Set<string>());
  const settled = inserts.settled();
  const before = drawn.current;
  const changed = settled && (before === null || !sameKeys(before.keys, keys));
  useLayoutEffect(() => {
    inserts.seen();
    drawn.current = { keys, rows };
    if (!changed) return;
    for (const key of keys)
      if (before === null || !before.keys.includes(key))
        entered.current.add(key);
    inserts.announce();
    redraw((count: number) => count + 1);
  });
  // A section arriving in view draws nothing yet; one whose rows changed draws the rows it had.
  if (changed && before === null) return null;
  // The rows it had, in their order: those still there with their current content (so a placeholder becoming its row is drawn now, not inside the animation), those going as they were.
  const drawnRows =
    changed && before !== null
      ? before.keys.map((key: string, at: number) => {
          const now = keys.indexOf(key);
          return now < 0 ? before.rows[at] : rows[now];
        })
      : rows;
  const shown = drawnRows.map((row) =>
    isValidElement(row) && row.key !== null && entered.current.has(row.key) ? (
      <EnteringRow key={row.key}>{row as ReactElement}</EnteringRow>
    ) : (
      row
    ),
  );
  return (
    <Section
      modifiers={[
        ...props.plate,
        // The header in sentence case at the section header's weight, never small capitals (ui.md 6.8), as `ListSection` draws it.
        ...(title === undefined ? [] : [headerProminence("increased")]),
      ]}
      {...(title === undefined || props.header !== undefined ? {} : { title })}
      {...(props.header === undefined ? {} : { header: props.header })}
      {...(props.footer === undefined ? {} : { footer: props.footer })}
    >
      {shown}
    </Section>
  );
}

/** The leading column a group declares, or null when it leaves it to be read from its rows. */
function declaredColumn(
  declared: FormSectionProps["leadingColumn"],
): LeadingColumn | null {
  if (declared === undefined) return null;
  return declared === "avatar" ? "wide" : "symbol";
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
  const column = declaredColumn(props.leadingColumn) ?? leadingColumnOf(props);
  const fields = props.fields === true;
  const footer = iosFooter(theme, props.footer, line, fields);
  const header =
    fields && props.title !== undefined ? (
      <Text modifiers={fieldTextInset(theme).header}>{props.title}</Text>
    ) : undefined;
  return (
    <FieldLineContext value={line !== null}>
      <LeadingColumnContext value={column}>
        {theme.platform === "android" ? (
          <AndroidSection {...props} line={line} />
        ) : (
          <IosSection
            section={props}
            plate={rowPlate(fields, raised, theme.layout.item)}
            header={header}
            footer={footer}
          />
        )}
      </LeadingColumnContext>
    </FieldLineContext>
  );
}
