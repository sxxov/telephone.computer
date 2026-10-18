import { useRouter } from "expo-router";
import { WhatsAppCodeStage } from "../components/WhatsAppCodeStage";
import { WhatsAppNumberStage } from "../components/WhatsAppNumberStage";
import { whatsAppLogin } from "../whatsapp";
import { useWhatsAppStages } from "../whatsapp-stage-hook";

/** Where "Open Settings" goes on a refused relink: Settings lists the linked chat apps, where WhatsApp is unlinked. */
const SETTINGS_PATH = "/settings";

/**
 * FTUE05 to FTUE05c, linking WhatsApp in stages: the number, then the code,
 * what to do in WhatsApp and the wait (C137 removed Before You Switch). The
 * login behind it keeps going when the person leaves for WhatsApp.
 */
export function WhatsAppLinkScreen() {
  const router = useRouter();
  const stages = useWhatsAppStages();
  const { state } = stages;
  const leave = () => router.back();
  if (state.stage === "code")
    return (
      <WhatsAppCodeStage
        view={stages.view}
        onBack={stages.back}
        onOpenWhatsApp={() => void whatsAppLogin.openWhatsApp()}
        onNewCode={stages.renew}
        onOpenSettings={() => router.push(SETTINGS_PATH)}
        onContinue={leave}
      />
    );
  return (
    <WhatsAppNumberStage
      state={state}
      dispatch={stages.dispatch}
      valid={stages.phone !== null}
      onContinue={stages.request}
    />
  );
}
