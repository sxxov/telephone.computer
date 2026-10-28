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
 * What the other phones' rows will be while the devices are read: a phone's tile and words with its Revoke. This phone
 * is not among them, it is drawn real at once; the count is how many other phones the account last had. The first time it
 * is unknown: the group holds one row's room in its first frame and closes it if there are none, and a remembered none
 * holds no room (C146).
 */
const DEVICE_ROWS = {
  leading: "tile",
  subtitle: true,
  trailing: "button",
  button: { label: "Revoke", icon: "exit" },
  rows: "unknown",
  label: "Loading devices",
} as const;

/** This phone's own row: it is known without the server, so it is real from the first frame, with no button (signing out ends it). */
const THIS_PHONE = {
  title: "This phone",
  subtitle: "This device",
  lines: 1,
  leading: { kind: "tile", icon: "phone" },
} as const;

/** The devices signed in to the account, read a page at a time, and a revoke for each other phone. */
export function DevicesGroup(props: r<DevicesViewProps>) {
  // This phone is the group's lead row; the paged read holds the other phones, and none of them is not an empty group.
  const others = props.read.items.filter(
    (device: r<DeviceView>) => !device.current,
  );
  const read = {
    ...props.read,
    items: others,
    state: props.read.state === "empty" ? "ready" : props.read.state,
  } as const;
  return (
    <PagedSection
      title="Devices"
      leadingColumn="glyph"
      noun="devices"
      empty="No devices yet."
      lead={THIS_PHONE}
      read={read}
      skeleton={useRememberedShape(
        DEVICE_ROWS,
        "settings.devices.others",
        read,
      )}
      row={(device: r<DeviceView>) => deviceRow(device, props.revoking)}
      {...(props.footer === "" ? {} : { footer: props.footer })}
    />
  );
}
