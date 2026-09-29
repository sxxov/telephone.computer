import {
  MetaLoginSubmission,
  type LocalConnection,
  type MetaLoginStatus,
} from "@telephone/contracts/connector";
import type { SourceNetwork } from "@telephone/contracts/source";
import { useEffect, useRef, useState } from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";

import {
  cancelMetaLogin,
  openConnector,
  readMetaLoginStep,
  startMetaLogin,
  submitMetaLoginStep,
} from "../../connectors/runtime";

interface MetaLoginFormProps {
  network: Extract<SourceNetwork, "instagram" | "facebook_messenger">;
  onClose(): void;
}

export function MetaLoginForm(props: r<MetaLoginFormProps>) {
  const [status, setStatus] = useState<r<MetaLoginStatus> | null>(null);
  const [values, setValues] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const connectionRef = useRef<LocalConnection | null>(null);
  const statusRef = useRef<r<MetaLoginStatus> | null>(null);
  const pollPending = useRef(false);

  function showStatus(next: r<MetaLoginStatus>) {
    if (
      next.status !== "input_required" ||
      statusRef.current?.status !== "input_required" ||
      statusRef.current.stepToken !== next.stepToken
    ) {
      setValues({});
    }
    statusRef.current = next;
    setStatus(next);
  }

  useEffect(() => {
    let active = true;
    let poll: ReturnType<typeof setInterval> | null = null;
    void (async () => {
      try {
        const connection = await openConnector(props.network);
        if (!active) return;
        connectionRef.current = connection;
        const started = await startMetaLogin(connection);
        if (!active) {
          await cancelMetaLogin(connection, started.attemptId);
          return;
        }
        showStatus(started);
        poll = setInterval(() => {
          const current = statusRef.current;
          if (
            pollPending.current ||
            current === null ||
            current.status === "linked" ||
            current.status === "cancelled" ||
            current.status === "failed"
          ) {
            return;
          }
          pollPending.current = true;
          void readMetaLoginStep(connection, current.attemptId)
            .then((next: r<MetaLoginStatus>) => {
              if (active) showStatus(next);
            })
            .catch(() => {
              if (active) setError("Could not read the current login step");
            })
            .finally(() => {
              pollPending.current = false;
            });
        }, 500);
      } catch {
        if (active) setError("This source login could not start");
      }
    })();
    return () => {
      active = false;
      if (poll !== null) clearInterval(poll);
      const connection = connectionRef.current;
      const current = statusRef.current;
      if (
        connection !== null &&
        current !== null &&
        current.status !== "linked" &&
        current.status !== "cancelled" &&
        current.status !== "failed"
      ) {
        void cancelMetaLogin(connection, current.attemptId);
      }
    };
  }, [props.network]);

  async function submit() {
    const connection = connectionRef.current;
    const current = statusRef.current;
    if (connection === null || current?.status !== "input_required") return;
    const fields = current.fields.map(
      (field: r<(typeof current.fields)[number]>) => ({
        id: field.id,
        value: values[field.id] ?? "",
      }),
    );
    if (
      fields.some((field: r<(typeof fields)[number]>) => field.value === "")
    ) {
      setError("Complete every field before continuing");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const submission = MetaLoginSubmission.assert({
        version: 1,
        connectionId: connection.connectionId,
        generation: connection.generation,
        network: connection.network,
        attemptId: current.attemptId,
        stepToken: current.stepToken,
        fields,
      });
      await submitMetaLoginStep(connection, submission);
      setValues({});
      showStatus(await readMetaLoginStep(connection, current.attemptId));
    } catch {
      setError("Could not submit this login step");
    } finally {
      setBusy(false);
    }
  }

  async function cancel() {
    const connection = connectionRef.current;
    const current = statusRef.current;
    if (connection === null || current === null) return;
    setBusy(true);
    setValues({});
    try {
      showStatus(await cancelMetaLogin(connection, current.attemptId));
    } catch {
      setError("Could not cancel this login attempt");
    } finally {
      setBusy(false);
    }
  }

  const title =
    props.network === "instagram" ? "Link Instagram" : "Link Messenger";
  return (
    <View style={styles.form}>
      <Text style={styles.title}>{title}</Text>
      {status?.status === "input_required" && (
        <>
          {status.instructions !== "" && (
            <Text style={styles.instructions}>{status.instructions}</Text>
          )}
          {status.fields.map((field: r<(typeof status.fields)[number]>) => (
            <View key={field.id} style={styles.field}>
              <Text style={styles.label}>{field.label}</Text>
              {field.type === "select" ? (
                field.options.map(
                  (option: r<(typeof field.options)[number]>) => (
                    <Pressable
                      accessibilityRole="radio"
                      accessibilityState={{
                        selected: values[field.id] === option.id,
                      }}
                      key={option.id}
                      onPress={() =>
                        setValues((current: r<Record<string, string>>) => ({
                          ...current,
                          [field.id]: option.id,
                        }))
                      }
                      style={styles.choice}
                    >
                      <Text>{option.label}</Text>
                    </Pressable>
                  ),
                )
              ) : (
                <TextInput
                  accessibilityLabel={field.label}
                  autoCapitalize="none"
                  autoCorrect={false}
                  onChangeText={(value: string) =>
                    setValues((current: r<Record<string, string>>) => ({
                      ...current,
                      [field.id]: value,
                    }))
                  }
                  secureTextEntry={field.type === "password"}
                  style={styles.input}
                  value={values[field.id] ?? ""}
                />
              )}
            </View>
          ))}
          <Pressable
            disabled={busy}
            onPress={() => void submit()}
            style={styles.action}
          >
            <Text style={styles.actionText}>Continue</Text>
          </Pressable>
        </>
      )}
      {status?.status === "waiting_for_approval" && (
        <Text style={styles.instructions}>
          Approve this sign-in in the source app.
        </Text>
      )}
      {status?.status === "starting" && (
        <Text style={styles.instructions}>
          Preparing the next sign-in step…
        </Text>
      )}
      {status?.status === "cancelling" && (
        <Text style={styles.instructions}>
          Checking whether sign-in completed…
        </Text>
      )}
      {status?.status === "linked" && (
        <Text style={styles.instructions}>
          Linked account {status.accountId}
        </Text>
      )}
      {status?.status === "cancelled" && (
        <Text style={styles.instructions}>Sign-in cancelled</Text>
      )}
      {status?.status === "failed" && (
        <Text style={styles.instructions}>Sign-in stopped: {status.code}</Text>
      )}
      {error !== "" && <Text style={styles.error}>{error}</Text>}
      {status !== null &&
        status.status !== "linked" &&
        status.status !== "cancelled" &&
        status.status !== "failed" && (
          <Pressable
            disabled={busy}
            onPress={() => void cancel()}
            style={styles.cancel}
          >
            <Text>Cancel sign-in</Text>
          </Pressable>
        )}
      {(status?.status === "linked" ||
        status?.status === "cancelled" ||
        status?.status === "failed" ||
        (status === null && error !== "")) && (
        <Pressable onPress={props.onClose} style={styles.cancel}>
          <Text>Back to connections</Text>
        </Pressable>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  form: { width: "100%", paddingHorizontal: 20, paddingTop: 24 },
  title: { fontSize: 20, fontWeight: "600", color: "#101820" },
  instructions: { marginTop: 12, fontSize: 15, color: "#35454f" },
  field: { marginTop: 16 },
  label: { fontSize: 15, color: "#101820", marginBottom: 6 },
  input: { borderWidth: 1, borderColor: "#70818b", padding: 10, fontSize: 16 },
  choice: { borderWidth: 1, borderColor: "#70818b", padding: 10, marginTop: 6 },
  action: { marginTop: 20, padding: 12, backgroundColor: "#101820" },
  actionText: { color: "#ffffff", fontSize: 16 },
  cancel: { marginTop: 18, padding: 10 },
  error: { marginTop: 12, color: "#9a2020" },
});
