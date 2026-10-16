import { StyleSheet, Text, TextInput } from "react-native";
import { Action, Status } from "../../account/components/Form";
import { useWhatsAppLogin, whatsAppLogin } from "../whatsapp";

/** Links WhatsApp with a phone pairing code (U17). */
export function WhatsAppLink({
  inventory,
  hasAccount,
  disabled,
}: r<{
  inventory: "loading" | "ready" | "unavailable";
  hasAccount: boolean;
  disabled: boolean;
}>) {
  const login = useWhatsAppLogin();
  const inventoryText =
    inventory === "loading"
      ? "Checking saved WhatsApp account"
      : inventory === "unavailable"
        ? "Could not check saved WhatsApp account"
        : hasAccount
          ? "WhatsApp account saved on this device"
          : "";
  return (
    <>
      <Status text={login.message} />
      <Status text={inventoryText} />
      {!disabled && !login.active && inventory === "ready" && !hasAccount && (
        <Action
          label="Link WhatsApp with a phone code"
          disabled={login.busy}
          onPress={() => void whatsAppLogin.start()}
        />
      )}
      {login.phoneRequired && (
        <>
          <TextInput
            accessibilityLabel="WhatsApp phone number"
            keyboardType="phone-pad"
            maxLength={16}
            onChangeText={whatsAppLogin.setPhoneNumber}
            placeholder="+60123456789"
            style={styles.phone}
            value={login.phoneNumber}
          />
          <Action
            label="Get pairing code"
            disabled={login.busy}
            onPress={() => void whatsAppLogin.submitPhone()}
          />
        </>
      )}
      {login.pairingCode !== "" && (
        <>
          <Text selectable style={styles.code}>
            {login.pairingCode}
          </Text>
          <Action
            label="Open WhatsApp"
            onPress={() => void whatsAppLogin.openWhatsApp()}
          />
        </>
      )}
      {login.active && (
        <Action
          label="Cancel WhatsApp pairing"
          onPress={() => void whatsAppLogin.cancel()}
        />
      )}
    </>
  );
}

const styles = StyleSheet.create({
  phone: { marginTop: 16, padding: 12, borderWidth: 1, fontSize: 16 },
  code: { marginTop: 20, fontSize: 28, fontWeight: "600", letterSpacing: 3 },
});
