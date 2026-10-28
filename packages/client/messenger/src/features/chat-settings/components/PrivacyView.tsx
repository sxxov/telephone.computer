import { FormRow, FormSection } from "../../../ui";
import type { SourceFeatures } from "../source-features";

export type PrivacyViewProps = {
  /** The source's disappearing messages and encryption, where it reports them. */
  features: Pick<SourceFeatures, "disappearing" | "encryption">;
};

/**
 * Privacy & Security (C137): what the source app reports about the chat's
 * privacy, disappearing messages and end-to-end encryption. The app's own
 * actions are not here: Clear all memories ends the Memories section and
 * Remove from Space ends the Space section (ui.md 3.5). A source that reports
 * neither has no section.
 */
export function PrivacyView(props: r<PrivacyViewProps>) {
  const { features } = props;
  if (features.disappearing === undefined && features.encryption === undefined)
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
    </FormSection>
  );
}
