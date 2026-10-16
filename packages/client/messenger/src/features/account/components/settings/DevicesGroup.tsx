import { ConfirmDialog } from "../../../../ui/components/ConfirmDialog";
import { IconTile } from "../../../../ui/components/IconTile";
import { ListGroup } from "../../../../ui/components/ListGroup";
import { ListRow } from "../../../../ui/components/ListRow";
import { RowAction } from "../../../../ui/components/RowAction";
import { SectionHeader } from "../../../../ui/components/SectionHeader";
import { REVOKE_MESSAGE } from "../../devices";

/** One of the account's devices. This phone has no revoke: signing out ends it. */
export type DeviceView = {
  key: string;
  /** "This phone (Pixel 8)", "iPhone 17", or "Phone added 4 Oct 2026". */
  title: string;
  /** "Last active 2h ago" for another phone; this phone has the chip instead. */
  lastActive: string | null;
  current: boolean;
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
  /** The confirmation's title while one is asked, or null. */
  asking: string | null;
  revoking: boolean;
  onConfirmRevoke: () => void;
  onCancel: () => void;
};

function Device(props: r<{ device: DeviceView }>) {
  const { device } = props;
  return (
    <ListRow
      title={device.title}
      {...(device.current ? { chip: "This device" } : {})}
      {...(device.lastActive === null ? {} : { subtitle: device.lastActive })}
      leading={<IconTile icon="phone" tone={{ kind: 0 }} />}
      trailing={
        device.current ? undefined : (
          <RowAction
            label="Revoke"
            destructive
            accessibilityLabel={`Revoke ${device.title}`}
            onPress={device.onRevoke}
          />
        )
      }
    />
  );
}

/** The devices signed in to the account, and a revoke for each other phone behind a confirmation. */
export function DevicesGroup(props: r<DevicesViewProps>) {
  return (
    <>
      <SectionHeader title="Devices" />
      <ListGroup
        inset="icon"
        {...(props.footer === "" ? {} : { footer: props.footer })}
      >
        {props.state === "loading" && <ListRow title="Reading devices…" />}
        {props.state === "ready" && props.devices.length === 0 && (
          <ListRow title="No devices yet." />
        )}
        {props.state === "failed" && <ListRow title={props.failure} />}
        {props.state === "failed" && (
          <ListRow
            tinted
            title="Try again"
            leading={<IconTile icon="warning" tone="tint" />}
            onPress={props.onRetry}
          />
        )}
        {props.devices.map((device: r<DeviceView>) => (
          <Device key={device.key} device={device} />
        ))}
        {props.more !== null && (
          <ListRow
            tinted
            title={
              props.more.loading ? "Reading devices…" : "Show more devices"
            }
            disabled={props.more.loading}
            leading={<IconTile icon="more" tone="tint" />}
            onPress={props.more.onLoad}
          />
        )}
      </ListGroup>
      <ConfirmDialog
        visible={props.asking !== null}
        title={props.asking ?? ""}
        message={REVOKE_MESSAGE}
        actions={[
          {
            label: "Revoke",
            tone: "destructive",
            disabled: props.revoking,
            onPress: props.onConfirmRevoke,
          },
        ]}
        onCancel={props.onCancel}
      />
    </>
  );
}
