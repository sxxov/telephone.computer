import type { SourceNetwork } from "@common/contracts/source";
import { useState } from "react";
import { View } from "react-native";
import { IconTile } from "../../../ui/components/IconTile";
import { ListGroup } from "../../../ui/components/ListGroup";
import { ListRow } from "../../../ui/components/ListRow";
import { Text } from "../../../ui/components/Text";
import { FirstRunPage } from "../../../ui/shell/FirstRunPage";
import { useTheme } from "../../../ui/theme/useTheme";
import type { InputStep } from "../meta-stage";
import type { MetaCopy } from "../meta-copy";
import { LinkedArt } from "./LinkedArt";
import { MetaStepForm } from "./MetaStepForm";

type Values = Record<string, string>;
type Back = { onBack?: () => void };

/** FTUE06 and FTUE07's first page: what signing in does, and the button that starts it. */
export function MetaIntroPage(
  props: r<
    Back & {
      copy: MetaCopy;
      available: boolean;
      busy: boolean;
      onStart: () => void;
    }
  >,
) {
  const theme = useTheme();
  return (
    <FirstRunPage
      title={`Link ${props.copy.name}`}
      subtitle={props.copy.subtitle}
      {...(props.onBack === undefined ? {} : { onBack: props.onBack })}
      actions={{
        primary: {
          label: props.copy.button,
          disabled: !props.available || props.busy,
          onPress: props.onStart,
        },
      }}
    >
      <ListGroup inset="icon">
        {props.copy.facts.map((fact: r<MetaCopy["facts"][number]>) => (
          <ListRow
            key={fact.title}
            leading={<IconTile round icon={fact.icon} />}
            title={fact.title}
            subtitle={fact.detail}
          />
        ))}
      </ListGroup>
      {!props.available && (
        <View style={{ marginTop: theme.space.md }}>
          <Text role="callout" color="labelSecondary">
            {props.copy.name} linking is temporarily unavailable.
          </Text>
        </View>
      )}
    </FirstRunPage>
  );
}

/** A sign-in the source is still moving on: nothing for the person to type. */
export function MetaWorkingPage(
  props: r<Back & { copy: MetaCopy; onCancel: () => void }>,
) {
  return (
    <FirstRunPage
      title={`Linking ${props.copy.name}`}
      subtitle="This takes a few seconds."
      {...(props.onBack === undefined ? {} : { onBack: props.onBack })}
      actions={{
        primary: { label: "Cancel sign-in", onPress: props.onCancel },
      }}
    >
      <ListGroup inset="icon">
        <ListRow
          leading={<IconTile round icon="clock" />}
          title={`Waiting for ${props.copy.name}…`}
          subtitle="If it asks you to approve this sign-in in its app, do that now."
        />
      </ListGroup>
    </FirstRunPage>
  );
}

/** One input step of the sign-in: the fields the source asks for. Key it by the step's token. */
export function MetaStepPage(
  props: r<
    Back & {
      copy: MetaCopy;
      step: InputStep;
      busy: boolean;
      error: string;
      onSubmit: (values: r<Values>) => void;
      onCancel: () => void;
    }
  >,
) {
  const [values, setValues] = useState<Values>({});
  const submit = () => props.onSubmit(values);
  return (
    <FirstRunPage
      title={`Sign In to ${props.copy.name}`}
      {...(props.step.instructions === ""
        ? {}
        : { subtitle: props.step.instructions })}
      {...(props.onBack === undefined ? {} : { onBack: props.onBack })}
      actions={{
        primary: { label: "Continue", disabled: props.busy, onPress: submit },
        secondary: { label: "Cancel sign-in", onPress: props.onCancel },
      }}
    >
      <MetaStepForm
        step={props.step}
        values={values}
        onChange={(id: string, value: string) =>
          setValues((current: r<Values>) => ({ ...current, [id]: value }))
        }
        onSubmit={submit}
        error={props.error}
      />
    </FirstRunPage>
  );
}

/** FTUE06 and FTUE07's linked page. In the first run it goes on to the import or back to link another app. */
export function MetaLinkedPage(
  props: r<{
    copy: MetaCopy;
    network: SourceNetwork;
    firstRun: boolean;
    onContinue: () => void;
    onLinkAnother: () => void;
  }>,
) {
  return (
    <FirstRunPage
      title={`${props.copy.name} Linked`}
      subtitle={`Your ${props.copy.name} chats will start showing up in a moment.`}
      illustration={<LinkedArt network={props.network} />}
      actions={{
        primary: {
          label: props.firstRun ? "Continue" : "Done",
          onPress: props.onContinue,
        },
        ...(props.firstRun
          ? {
              secondary: {
                label: "Link another app",
                onPress: props.onLinkAnother,
              },
            }
          : {}),
      }}
    />
  );
}

/** The sign-in ended without linking: why, and a new try. */
export function MetaEndedPage(
  props: r<Back & { copy: MetaCopy; message: string; onRetry: () => void }>,
) {
  return (
    <FirstRunPage
      title="Sign-In Stopped"
      subtitle={`${props.copy.name} was not linked.`}
      {...(props.onBack === undefined ? {} : { onBack: props.onBack })}
      actions={{ primary: { label: "Try again", onPress: props.onRetry } }}
    >
      <ListGroup inset="icon">
        <ListRow
          leading={<IconTile round icon="info" />}
          title={props.message}
        />
      </ListGroup>
    </FirstRunPage>
  );
}

/** Another sign-in holds the connector: this one waits for it to end. */
export function MetaBusyPage(
  props: r<Back & { copy: MetaCopy; onLeave: () => void }>,
) {
  return (
    <FirstRunPage
      title={`Link ${props.copy.name}`}
      {...(props.onBack === undefined ? {} : { onBack: props.onBack })}
      actions={{ primary: { label: "Back", onPress: props.onLeave } }}
    >
      <ListGroup inset="icon">
        <ListRow
          leading={<IconTile round icon="info" />}
          title="Another sign-in is in progress"
          subtitle="Finish or cancel it first."
        />
      </ListGroup>
    </FirstRunPage>
  );
}
