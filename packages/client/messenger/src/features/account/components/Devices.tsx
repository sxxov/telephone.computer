import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { useDevices, useRevokeDevice, type SignedInAccount } from "../api";
import {
  deviceErrorText,
  deviceName,
  revokeQuestion,
  revokeText,
  type Device,
} from "../devices";
import { Action, ConfirmAction, Status } from "./Form";

const addedOn = (ms: number) =>
  new Date(ms).toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
    year: "numeric",
  });

/** One device and its revoke action, which asks first. */
function DeviceRow(
  props: r<{
    device: Device;
    asking: boolean;
    busy: boolean;
    onAsk: () => void;
    onCancel: () => void;
    onRevoke: () => void;
  }>,
) {
  const { device } = props;
  return (
    <View style={styles.row}>
      <Text style={styles.name}>{deviceName(device, addedOn)}</Text>
      <ConfirmAction
        label={device.current ? "Revoke this phone" : "Revoke"}
        question={revokeQuestion(device)}
        confirmLabel={device.current ? "Revoke and sign out" : "Revoke device"}
        asking={props.asking}
        disabled={props.busy}
        onAsk={props.onAsk}
        onCancel={props.onCancel}
        onConfirm={props.onRevoke}
      />
    </View>
  );
}

/** The account's devices (messenger.md Settings); any of them, this phone too, can be revoked. */
export function Devices({ account }: r<{ account: SignedInAccount }>) {
  const devices = useDevices(account);
  const revoke = useRevokeDevice(account);
  const [asking, setAsking] = useState<string | null>(null);
  return (
    <>
      <Text style={styles.section}>Devices</Text>
      <Status
        text={
          devices.error !== null
            ? deviceErrorText(devices.error)
            : devices.pending
              ? "Reading devices…"
              : ""
        }
      />
      {devices.error !== null && (
        <Action label="Try again" onPress={devices.retry} />
      )}
      {devices.items.map((device: r<Device>) => (
        <DeviceRow
          key={device.deviceId}
          device={device}
          asking={asking === device.deviceId}
          busy={revoke.isPending}
          onAsk={() => setAsking(device.deviceId)}
          onCancel={() => setAsking(null)}
          onRevoke={() => {
            setAsking(null);
            revoke.mutate(device);
          }}
        />
      ))}
      {devices.hasMore && (
        <Action
          quiet
          label={devices.loadingMore ? "Reading devices…" : "Show more devices"}
          disabled={devices.loadingMore}
          onPress={devices.loadMore}
        />
      )}
      <Status
        text={
          revoke.isError
            ? deviceErrorText(revoke.error)
            : revokeText(revoke.data)
        }
      />
    </>
  );
}

const styles = StyleSheet.create({
  section: { marginTop: 24, fontSize: 20, fontWeight: "600", color: "#101820" },
  row: {
    marginTop: 12,
    paddingBottom: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: "#c9d3d9",
  },
  name: { fontSize: 16, fontWeight: "600", color: "#101820" },
});
