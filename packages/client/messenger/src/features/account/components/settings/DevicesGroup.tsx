import { IconTile } from "../../../../ui/components/IconTile";
import { FormRow } from "../../../../ui/form/FormRow";
import { FormSection } from "../../../../ui/form/FormSection";
import { TRY_AGAIN, reading, showMore } from "../../../../lib/copy";

/** One of the account's devices. This phone has no revoke: signing out ends it. */
export type DeviceView = {
  key: string;
  /** "This phone (Pixel 8)", "iPhone 17", or "Phone added 4 Oct 2026". */
  title: string;
  /** "Last active 2h ago" for another phone; this phone says "This device" instead. */
  lastActive: string | null;
  current: boolean;
  /** Asks the confirmation that revokes the phone. */
  onRevoke: () => void;
};

export type DevicesViewProps = {
  devices: readonly DeviceView[];
  /** Why the list is not shown yet, and the way to try again. */
  state: "loading" | "failed" | "ready";
  failure: string;
  onRetry: () => void;
  more: { loading: boolean; onLoad: () => void } | null;
  /** What the last revoke answered, under the list. */
  footer: string;
  /** A revoke is running: the Revoke buttons wait for it. */
  revoking: boolean;
};

/** Another phone: its Revoke is a button at the end of its row, and on iOS a swipe too. Both ask first. */
function Device(props: r<{ device: DeviceView; revoking: boolean }>) {
  const { device } = props;
  return (
    <FormRow
      title={device.title}
      {...(device.current
        ? { subtitle: "This device" }
        : device.lastActive === null
          ? {}
          : { subtitle: device.lastActive })}
      leading={<IconTile icon="phone" tone="muted" />}
      {...(device.current
        ? {}
        : {
            button: {
              label: "Revoke",
              accessibilityLabel: `Revoke ${device.title}`,
              icon: "exit" as const,
              destructive: true,
              disabled: props.revoking,
              onPress: device.onRevoke,
            },
            swipe: [
              { label: "Revoke", destructive: true, onPress: device.onRevoke },
            ],
          })}
    />
  );
}

/** The devices signed in to the account, and a revoke for each other phone, which asks first. */
export function DevicesGroup(props: r<DevicesViewProps>) {
  return (
    <FormSection
      title="Devices"
      {...(props.footer === "" ? {} : { footer: props.footer })}
    >
      {props.state === "loading" && <FormRow title={reading("devices")} busy />}
      {props.state === "ready" && props.devices.length === 0 && (
        <FormRow title="No devices yet." />
      )}
      {props.state === "failed" && (
        <FormRow title={props.failure} tone="destructive" />
      )}
      {props.state === "failed" && (
        <FormRow
          tone="tint"
          title={TRY_AGAIN}
          leading={<IconTile icon="warning" tone="tint" />}
          onPress={props.onRetry}
        />
      )}
      {props.devices.map((device: r<DeviceView>) => (
        <Device key={device.key} device={device} revoking={props.revoking} />
      ))}
      {props.more !== null && (
        <FormRow
          tone="tint"
          title={props.more.loading ? reading("devices") : showMore("devices")}
          busy={props.more.loading}
          disabled={props.more.loading}
          leading={<IconTile icon="more" tone="tint" />}
          onPress={props.more.onLoad}
        />
      )}
    </FormSection>
  );
}
