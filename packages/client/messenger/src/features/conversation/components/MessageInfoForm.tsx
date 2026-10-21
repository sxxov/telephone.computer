import { FormRow, FormScreen, FormSection } from "../../../ui";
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

/**
 * A message's receipts as the kit's form (M14, C132): one titled group for
 * each list, each person a row with the time at its end, and the people a
 * list leaves out counted in a note under it. A list with nobody in it, and
 * nobody left out, is not drawn.
 */
export function MessageInfoForm(
  props: r<{ sections: readonly InfoSection[] }>,
) {
  const shown = props.sections.filter(
    (section: r<InfoSection>) => section.rows.length > 0 || section.more > 0,
  );
  return (
    <FormScreen header={{ title: "Message Info", display: "inline" }}>
      {shown.map((section: r<InfoSection>) => (
        <FormSection
          key={section.title}
          title={section.title}
          {...(section.more > 0 ? { footer: moreText(section.more) } : {})}
        >
          {section.rows.map((row: r<ReceiptRow>) => (
            <FormRow
              key={row.userId}
              title={row.name}
              trailing={{ kind: "value", value: row.time }}
            />
          ))}
        </FormSection>
      ))}
    </FormScreen>
  );
}
