import type { SourceNetwork } from "@common/contracts/source";
import { TRY_AGAIN } from "../../../lib/copy";
import {
  Callout,
  FlowPage,
  IconList,
  ListHeader,
  Spinner,
  Stack,
} from "../../../ui";
import type { MetaCopy } from "../meta-copy";
import { LinkedArt } from "./LinkedArt";

/**
 * Every Meta page keeps the system's back, and has a way back when it opened
 * the first run's stack on its own (from Settings on iOS).
 */
type Back = { opened?: boolean };

/**
 * What the app asks to do with the account, under the consent's title, each with its check: a group of its own, the
 * list's section-header role at the page's margin (the list's own edge), a group gap below the points above it.
 */
function Consent(props: r<{ consent: MetaCopy["consent"] }>) {
  return (
    <Stack>
      <ListHeader title={props.consent.title} first flush />
      <IconList
        items={props.consent.permissions.map((permission: string) => ({
          icon: "check" as const,
          text: permission,
        }))}
      />
    </Stack>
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
    <FlowPage
      title={`Link ${props.copy.name}`}
      subtitle={props.copy.subtitle}
      opened={props.opened === true}
      restAtEnd
      action={{
        primary: {
          label: props.copy.button,
          busy: props.busy,
          disabled: !props.available || props.busy,
          onPress: props.onStart,
        },
      }}
    >
      <Stack gap="section">
        <IconList
          items={props.copy.facts.map((fact: r<MetaCopy["facts"][number]>) => ({
            icon: fact.icon,
            text: fact.title,
            detail: fact.detail,
          }))}
        />
        <Consent consent={props.copy.consent} />
        {props.available ? null : (
          <Callout
            tone="warning"
            body={`${props.copy.name} linking is temporarily unavailable.`}
          />
        )}
      </Stack>
    </FlowPage>
  );
}

/** A sign-in the connector is still moving on, after the provider's page: nothing for the person to do. */
export function MetaWorkingPage(
  props: r<Back & { copy: MetaCopy; onCancel: () => void }>,
) {
  return (
    <FlowPage
      title={`Linking ${props.copy.name}`}
      subtitle="This takes a few seconds."
      opened={props.opened === true}
      action={{
        primary: { label: "Cancel sign-in", onPress: props.onCancel },
      }}
    >
      <Spinner label={`Checking your ${props.copy.name} sign-in…`} />
    </FlowPage>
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
    <FlowPage
      title={`${props.copy.name} Linked`}
      subtitle={`Your ${props.copy.name} chats will start showing up in a moment.`}
      illustration={<LinkedArt network={props.network} />}
      action={{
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
    <FlowPage
      title="Sign-In Stopped"
      subtitle={`${props.copy.name} was not linked.`}
      opened={props.opened === true}
      action={{ primary: { label: TRY_AGAIN, onPress: props.onRetry } }}
    >
      <Callout tone="destructive" body={props.message} />
    </FlowPage>
  );
}

/** Another sign-in holds the connector: this one waits for it to end. */
export function MetaBusyPage(
  props: r<Back & { copy: MetaCopy; onLeave: () => void }>,
) {
  return (
    <FlowPage
      title={`Link ${props.copy.name}`}
      opened={props.opened === true}
      action={{ primary: { label: "Back", onPress: props.onLeave } }}
    >
      <Callout
        tone="info"
        title="Another sign-in is in progress"
        body="Finish or cancel it first."
      />
    </FlowPage>
  );
}
