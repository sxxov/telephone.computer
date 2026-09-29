import { useEffect, useRef, useState } from "react";
import {
  Linking,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";

import type { ConfiguredAuthClient } from "../../auth/client";
import type { LinkedLocalAccount } from "../../connectors/runtime";
import { PaidGroups } from "../groups/PaidGroups";

interface AccountPanelProps {
  client: ConfiguredAuthClient;
  linkedAccounts: LinkedLocalAccount[];
  origin: string;
}

type AccountMode = "sign_in" | "sign_up" | "reset_request" | "reset_password";

export function AccountPanel({
  client,
  linkedAccounts,
  origin,
}: r<AccountPanelProps>) {
  const { data: session, isPending, refetch } = client.useSession();
  const [mode, setMode] = useState<AccountMode>("sign_in");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [resetToken, setResetToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const initialLinkHandled = useRef(false);

  useEffect(() => {
    let active = true;
    const acceptLink = async (link: string): Promise<void> => {
      let url: URL;
      try {
        url = new URL(link);
      } catch {
        return;
      }
      if (
        url.protocol !== "telephone-computer:" ||
        url.username !== "" ||
        url.password !== "" ||
        url.port !== "" ||
        url.pathname !== "" ||
        url.hash !== ""
      ) {
        return;
      }
      if (url.hostname === "verified") {
        if (!active) return;
        setStatus(
          url.searchParams.has("error")
            ? "Verification link expired or invalid"
            : "Checking email verification",
        );
        try {
          await refetch();
        } catch {
          if (active) setStatus("Could not check email verification");
        }
      } else if (url.hostname === "reset") {
        const token = url.searchParams.get("token");
        if (!active) return;
        if (token === null || token.length === 0 || token.length > 1024) {
          setStatus("Reset link expired or invalid");
          return;
        }
        setResetToken(token);
        setPassword("");
        setMode("reset_password");
        setStatus("Enter a new password");
      }
    };
    const subscription = Linking.addEventListener(
      "url",
      (event: r<{ url: string }>) => {
        void acceptLink(event.url);
      },
    );
    void Linking.getInitialURL()
      .then((url: string | null) => {
        if (active && !initialLinkHandled.current) {
          initialLinkHandled.current = true;
          if (url !== null) void acceptLink(url);
        }
      })
      .catch(() => {
        if (active) setStatus("Could not open account link");
      });
    return () => {
      active = false;
      subscription.remove();
    };
  }, [refetch]);

  async function submit(): Promise<void> {
    setBusy(true);
    setStatus("");
    try {
      if (mode === "sign_up") {
        const result = await client.signUp.email({
          name: name.trim(),
          email: email.trim(),
          password,
          callbackURL: "telephone-computer://verified",
        });
        setStatus(
          result.error === null
            ? "Check your email to verify your account"
            : "Could not create account",
        );
      } else if (mode === "sign_in") {
        const result = await client.signIn.email({
          email: email.trim(),
          password,
        });
        setStatus(
          result.error === null
            ? "Signed in"
            : result.error?.code === "EMAIL_NOT_VERIFIED"
              ? "Verify your email before signing in"
              : "Could not sign in",
        );
        if (result.error === null) await refetch();
      } else if (mode === "reset_request") {
        const result = await client.requestPasswordReset({
          email: email.trim(),
          redirectTo: "telephone-computer://reset",
        });
        setStatus(
          result.error === null
            ? "If this account exists, check your email for a reset link"
            : "Could not request a reset link",
        );
      } else {
        const result = await client.resetPassword({
          newPassword: password,
          token: resetToken,
        });
        if (result.error === null) {
          setResetToken("");
          setMode("sign_in");
        }
        setStatus(
          result.error === null
            ? "Password updated. Sign in again"
            : "Reset link expired or invalid",
        );
      }
    } catch {
      setStatus("Account service unavailable");
    } finally {
      setPassword("");
      setBusy(false);
    }
  }

  async function resendVerification(): Promise<void> {
    setBusy(true);
    try {
      const result = await client.sendVerificationEmail({
        email: email.trim(),
        callbackURL: "telephone-computer://verified",
      });
      setStatus(
        result.error === null
          ? "If verification is needed, check your email"
          : "Could not request verification",
      );
    } catch {
      setStatus("Account service unavailable");
    } finally {
      setBusy(false);
    }
  }

  async function signOut(): Promise<void> {
    setBusy(true);
    try {
      const result = await client.signOut();
      setStatus(result.error === null ? "Signed out" : "Could not sign out");
      if (result.error === null) await refetch();
    } catch {
      setStatus("Account service unavailable");
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={styles.section}>
      <Text style={styles.title}>AI account</Text>
      {isPending ? (
        <Text style={styles.detail}>Checking account session…</Text>
      ) : session === null || mode === "reset_password" ? (
        <>
          {mode === "sign_up" && (
            <TextInput
              accessibilityLabel="Account name"
              autoCapitalize="words"
              onChangeText={setName}
              placeholder="Name"
              style={styles.input}
              value={name}
            />
          )}
          {mode !== "reset_password" && (
            <TextInput
              accessibilityLabel="Account email"
              autoCapitalize="none"
              autoComplete="email"
              keyboardType="email-address"
              onChangeText={setEmail}
              placeholder="Email"
              style={styles.input}
              value={email}
            />
          )}
          {mode !== "reset_request" && (
            <TextInput
              accessibilityLabel={
                mode === "reset_password" ? "New password" : "Account password"
              }
              autoCapitalize="none"
              onChangeText={setPassword}
              placeholder={
                mode === "reset_password" ? "New password" : "Password"
              }
              secureTextEntry
              style={styles.input}
              value={password}
            />
          )}
          <Pressable
            disabled={busy}
            onPress={() => void submit()}
            style={styles.action}
          >
            <Text style={styles.actionText}>
              {mode === "sign_in"
                ? "Sign in"
                : mode === "sign_up"
                  ? "Create account"
                  : mode === "reset_request"
                    ? "Request reset link"
                    : "Set new password"}
            </Text>
          </Pressable>
          {mode !== "reset_password" && (
            <>
              <Pressable
                disabled={busy}
                onPress={() =>
                  setMode(mode === "sign_up" ? "sign_in" : "sign_up")
                }
              >
                <Text style={styles.link}>
                  {mode === "sign_up"
                    ? "Already have an account? Sign in"
                    : "Create an account"}
                </Text>
              </Pressable>
              <Pressable
                disabled={busy}
                onPress={() =>
                  setMode(
                    mode === "reset_request" ? "sign_in" : "reset_request",
                  )
                }
              >
                <Text style={styles.link}>
                  {mode === "reset_request"
                    ? "Back to sign in"
                    : "Forgot password?"}
                </Text>
              </Pressable>
              {mode === "sign_in" && email.trim() !== "" && (
                <Pressable
                  disabled={busy}
                  onPress={() => void resendVerification()}
                >
                  <Text style={styles.link}>Resend verification email</Text>
                </Pressable>
              )}
            </>
          )}
        </>
      ) : (
        <>
          <Text style={styles.detail}>{session.user.email}</Text>
          <PaidGroups
            client={client}
            linkedAccounts={linkedAccounts}
            origin={origin}
            sessionId={session.session.id}
            userId={session.user.id}
          />
          <Pressable
            disabled={busy}
            onPress={() => void signOut()}
            style={styles.action}
          >
            <Text style={styles.actionText}>Sign out</Text>
          </Pressable>
        </>
      )}
      {status !== "" && <Text style={styles.detail}>{status}</Text>}
    </View>
  );
}

const styles = StyleSheet.create({
  section: { width: "100%", paddingHorizontal: 20, paddingTop: 24 },
  title: { fontSize: 20, fontWeight: "600", color: "#101820" },
  detail: { marginTop: 10, color: "#35454f" },
  input: { marginTop: 12, borderWidth: 1, borderColor: "#70818b", padding: 12 },
  action: { marginTop: 14, padding: 12, backgroundColor: "#101820" },
  actionText: { color: "#ffffff", fontSize: 16 },
  link: { marginTop: 12, color: "#183d70" },
});
