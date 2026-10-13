import type { MetaLoginStatus } from "@common/contracts/connector";
import { useState } from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { Action } from "../../account/components/Form";

type InputStep = Extract<MetaLoginStatus, { status: "input_required" }>;
type StepField = InputStep["fields"][number];
type Values = Record<string, string>;

/** What a step that needs nothing typed says. */
export function stepText(status: r<MetaLoginStatus> | null): string {
  switch (status?.status) {
    case undefined:
    case "starting":
      return "Preparing the next sign-in step…";
    case "input_required":
      return status.instructions;
    case "waiting_for_approval":
      return "Approve this sign-in in the source app.";
    case "cancelling":
      return "Checking whether sign-in completed…";
    case "cancelled":
      return "Sign-in cancelled.";
    case "linked":
      return "Account linked. Its chats appear in Chats.";
    case "failed":
      return `Sign-in stopped: ${status.code}.`;
  }
}

function FieldInput(
  props: r<{
    field: StepField;
    value: string;
    onChange: (value: string) => void;
  }>,
) {
  const { field } = props;
  if (field.type === "select")
    return (
      <View style={styles.field}>
        <Text style={styles.label}>{field.label}</Text>
        {field.options.map((option: r<{ id: string; label: string }>) => (
          <Pressable
            key={option.id}
            accessibilityRole="radio"
            accessibilityState={{ selected: props.value === option.id }}
            onPress={() => props.onChange(option.id)}
            style={[styles.choice, props.value === option.id && styles.chosen]}
          >
            <Text>{option.label}</Text>
          </Pressable>
        ))}
      </View>
    );
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{field.label}</Text>
      <TextInput
        accessibilityLabel={field.label}
        autoCapitalize="none"
        autoCorrect={false}
        onChangeText={props.onChange}
        secureTextEntry={field.type === "password"}
        style={styles.input}
        value={props.value}
      />
    </View>
  );
}

/**
 * The fields of one sign-in step. Typed values live only here, for this
 * step; a new step starts empty.
 */
export function MetaLoginStep(
  props: r<{
    step: InputStep;
    busy: boolean;
    onSubmit: (values: r<Values>) => void;
  }>,
) {
  const [values, setValues] = useState<Values>({});
  return (
    <>
      {props.step.fields.map((field: r<StepField>) => (
        <FieldInput
          key={field.id}
          field={field}
          value={values[field.id] ?? ""}
          onChange={(value: string) =>
            setValues((current: r<Values>) => ({
              ...current,
              [field.id]: value,
            }))
          }
        />
      ))}
      <Action
        label="Continue"
        disabled={props.busy}
        onPress={() => props.onSubmit(values)}
      />
    </>
  );
}

const styles = StyleSheet.create({
  field: { marginTop: 16 },
  label: { fontSize: 15, color: "#101820", marginBottom: 6 },
  input: { borderWidth: 1, borderColor: "#70818b", padding: 10, fontSize: 16 },
  choice: { borderWidth: 1, borderColor: "#70818b", padding: 10, marginTop: 6 },
  chosen: { backgroundColor: "#dfe8ee" },
});
