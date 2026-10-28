import { useRememberedShape } from "../../../last-known";
import { PagedSection, type PagedSectionProps } from "../../../../ui";

/** One of the account's devices. This phone has no revoke: signing out ends it. */
export type DeviceView = {
  key: string;
  /** "This phone", "iPhone 17", or "Phone added 4 Oct 2026". */
  title: string;
  /** "Last active 2h ago" for another phone; this phone says "This device" instead. */
  lastActive: string | null;
  current: boolean;
  /** Asks the confirmation that revokes the phone. */
  onRevoke: () => void;
};

export type DevicesViewProps = {
  /** The devices, read a page at a time. */
  read: PagedSectionProps<DeviceView>["read"];
  /** What the last revoke answered, or why the list could not be read, under it. */
  footer: string;
  /** A revoke is running: the Revoke buttons wait for it. */
  revoking: boolean;
};

/** A device's row: this phone says so; another has its Revoke button, which asks first. */
function deviceRow(device: r<DeviceView>, revoking: boolean) {
  return {
    key: device.key,
    title: device.title,
    // A device's name is a name given to a thing: one line, ending in an ellipsis, never wrapping mid-identifier (AD0-40).
    lines: 1 as const,
    leading: { kind: "tile" as const, icon: "phone" as const },
    ...(device.current
      ? { subtitle: "This device" }
      : {
          ...(device.lastActive === null
            ? {}
            : { subtitle: device.lastActive }),
          trailing: {
            kind: "button" as const,
            label: "Revoke",
            accessibilityLabel: `Revoke ${device.title}`,
            icon: "exit" as const,
            tone: "destructive" as const,
            disabled: revoking,
            onPress: device.onRevoke,
          },
        }),
  };
}

/**
 * What the rows will be while the devices are read: This phone, with no button, which is always there (the count is
 * remembered per phone after the first opening, so later openings draw as many as the account has; C146).
 */
const DEVICE_ROWS = {
  leading: "tile",
  subtitle: true,
  trailing: [null, "button", "button"],
  button: { label: "Revoke", icon: "exit" },
  rows: 1,
  label: "Loading devices",
} as const;

/** The devices signed in to the account, read a page at a time, and a revoke for each other phone. */
export function DevicesGroup(props: r<DevicesViewProps>) {
  return (
    <PagedSection
      title="Devices"
      noun="devices"
      empty="No devices yet."
      read={props.read}
      skeleton={useRememberedShape(DEVICE_ROWS, "settings.devices", props.read)}
      row={(device: r<DeviceView>) => deviceRow(device, props.revoking)}
      {...(props.footer === "" ? {} : { footer: props.footer })}
    />
  );
}
