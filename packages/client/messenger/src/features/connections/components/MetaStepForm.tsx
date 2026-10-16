import { FieldRow } from "../../../ui/components/FieldRow";
import { Icon } from "../../../ui/components/Icon";
import { ListGroup } from "../../../ui/components/ListGroup";
import { ListRow } from "../../../ui/components/ListRow";
import { Text } from "../../../ui/components/Text";
import { SectionHeader } from "../../../ui/components/SectionHeader";
import type { InputStep } from "../meta-stage";

type Field = InputStep["fields"][number];
type Values = Record<string, string>;

const FIELD_KINDS = {
  identifier: "text",
  password: "secret",
  verification_code: "code",
} as const;

function SelectField(
  props: r<{
    field: Extract<Field, { type: "select" }>;
    value: string;
    onChange: (value: string) => void;
  }>,
) {
  return (
    <>
      <SectionHeader title={props.field.label} />
      <ListGroup>
        {props.field.options.map((option: r<{ id: string; label: string }>) => (
          <ListRow
            key={option.id}
            title={option.label}
            trailing={
              props.value === option.id ? (
                <Icon name="check" color="tint" label="Selected" />
              ) : undefined
            }
            onPress={() => props.onChange(option.id)}
          />
        ))}
      </ListGroup>
    </>
  );
}

/**
 * The fields of one sign-in step, as the source asks for them. The values are
 * the screen's, for this step only: a new step starts empty. They go to the
 * connector on this phone and nowhere else, and are never kept.
 */
export function MetaStepForm(
  props: r<{
    step: InputStep;
    values: Values;
    onChange: (id: string, value: string) => void;
    onSubmit: () => void;
    error: string;
  }>,
) {
  return (
    <>
      <ListGroup>
        {props.step.fields
          .filter((field: r<Field>) => field.type !== "select")
          .map((field: r<Field>) => (
            <FieldRow
              key={field.id}
              stacked
              label={field.label}
              kind={field.type === "select" ? "text" : FIELD_KINDS[field.type]}
              value={props.values[field.id] ?? ""}
              onChangeText={(value: string) => props.onChange(field.id, value)}
              onSubmit={props.onSubmit}
            />
          ))}
      </ListGroup>
      {props.step.fields.map(
        (field: r<Field>) =>
          field.type === "select" && (
            <SelectField
              key={field.id}
              field={field}
              value={props.values[field.id] ?? ""}
              onChange={(value: string) => props.onChange(field.id, value)}
            />
          ),
      )}
      {props.error !== "" && (
        <Text role="callout" color="error">
          {props.error}
        </Text>
      )}
    </>
  );
}
