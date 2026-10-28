import { FormRow, FormSection } from "../../../ui";
import type { SourceFeatures } from "../source-features";

export type PrivacyViewProps = {
  /** The source's disappearing messages, encryption and who may change the group, where it reports them. */
  features: Pick<SourceFeatures, "disappearing" | "encryption" | "permissions">;
};

/**
 * Privacy & Security (C137): what the source app reports about the chat's
 * privacy, in ui.md 3.5's order: disappearing messages, end-to-end encryption
 * and who may change the group, as segments of one grouped section. The app's
 * own actions are not here: Clear all memories ends the Memories section and
 * Remove from Space ends the Space section. A source that reports none of
 * them has no section.
 */
export function PrivacyView(props: r<PrivacyViewProps>) {
  const { features } = props;
  if (
    features.disappearing === undefined &&
    features.encryption === undefined &&
    features.permissions === undefined
  )
    return null;
  return (
    <FormSection title="Privacy & Security">
      {features.disappearing !== undefined && (
        <FormRow
          title="Disappearing messages"
          leading={{ kind: "tile", icon: "timer", tone: "neutral" }}
          trailing={{ kind: "value", value: features.disappearing }}
        />
      )}
      {features.encryption !== undefined && (
        <FormRow
          title="Encryption"
          subtitle={features.encryption}
          leading={{ kind: "tile", icon: "lock", tone: "neutral" }}
        />
      )}
      {features.permissions !== undefined && (
        <FormRow
          title="Group permissions"
          subtitle={features.permissions}
          leading={{ kind: "tile", icon: "settings", tone: "neutral" }}
        />
      )}
    </FormSection>
  );
}
