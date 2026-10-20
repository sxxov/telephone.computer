import type { SourceNetwork } from "@common/contracts/source";
import { IconTile } from "../../../ui/components/IconTile";
import type { IconName } from "../../../ui/icons";
import { FirstRunPage } from "../../../ui/shell/FirstRunPage";
import { FormRow } from "../../../ui/form/FormRow";
import { FormSection } from "../../../ui/form/FormSection";
import type { MetaCopy } from "../meta-copy";
import { LinkedArt } from "./LinkedArt";
import { TRY_AGAIN } from "../../../lib/copy";

type Back = { onBack?: () => void };

/** One information row of a native form: a round tile, the words, and nothing to press. */
function Fact(props: r<{ icon: IconName; title: string; detail?: string }>) {
  return (
    <FormRow
      leading={<IconTile round icon={props.icon} />}
      title={props.title}
      {...(props.detail === undefined ? {} : { subtitle: props.detail })}
    />
  );
}

/** FTUE06 and FTUE07's first page: what signing in does, what the app asks, and the button that opens the provider's page. */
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
      form={
        <>
          <FormSection>
            {props.copy.facts.map((fact: r<MetaCopy["facts"][number]>) => (
              <Fact
                key={fact.title}
                icon={fact.icon}
                title={fact.title}
                detail={fact.detail}
              />
            ))}
          </FormSection>
          <FormSection
            title={props.copy.consent.title}
            {...(props.available
              ? {}
              : {
                  footer: `${props.copy.name} linking is temporarily unavailable.`,
                })}
          >
            {props.copy.consent.permissions.map((permission: string) => (
              <Fact key={permission} icon="check" title={permission} />
            ))}
          </FormSection>
        </>
      }
    />
  );
}

/** A sign-in the connector is still moving on, after the provider's page: nothing for the person to do. */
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
      form={
        <FormSection>
          <FormRow
            leading={<IconTile round icon="clock" />}
            title={`Checking your ${props.copy.name} sign-in…`}
            busy
          />
        </FormSection>
      }
    />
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
      actions={{ primary: { label: TRY_AGAIN, onPress: props.onRetry } }}
      form={
        <FormSection>
          <Fact icon="info" title={props.message} />
        </FormSection>
      }
    />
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
      form={
        <FormSection>
          <Fact
            icon="info"
            title="Another sign-in is in progress"
            detail="Finish or cancel it first."
          />
        </FormSection>
      }
    />
  );
}
