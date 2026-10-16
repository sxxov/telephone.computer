import { useRouter } from "expo-router";
import { useState } from "react";
import { CountrySheet } from "../components/CountrySheet";
import { WhatsAppBeforeStage } from "../components/WhatsAppBeforeStage";
import { WhatsAppCodeStage } from "../components/WhatsAppCodeStage";
import { WhatsAppNumberStage } from "../components/WhatsAppNumberStage";
import { whatsAppLogin } from "../whatsapp";
import { useWhatsAppStages } from "../whatsapp-stage-hook";

/**
 * FTUE05 to FTUE05c, linking WhatsApp in stages: the number, the steps to take
 * in WhatsApp, then the code and the wait. The login behind it keeps going
 * when the person leaves for WhatsApp.
 */
export function WhatsAppLinkScreen() {
  const router = useRouter();
  const stages = useWhatsAppStages();
  const [choosing, setChoosing] = useState(false);
  const { state } = stages;
  const leave = () => router.back();
  if (state.stage === "code")
    return (
      <WhatsAppCodeStage
        view={stages.view}
        onBack={stages.back}
        onOpenWhatsApp={() => void whatsAppLogin.openWhatsApp()}
        onNewCode={stages.renew}
        onContinue={leave}
      />
    );
  if (state.stage === "before")
    return (
      <WhatsAppBeforeStage onBack={stages.back} onGetCode={stages.request} />
    );
  return (
    <>
      <WhatsAppNumberStage
        state={state}
        dispatch={stages.dispatch}
        valid={stages.phone !== null}
        onBack={leave}
        onPickCountry={() => setChoosing(true)}
      />
      <CountrySheet
        visible={choosing}
        selected={state.country}
        onClose={() => setChoosing(false)}
        onSelect={(country) => {
          stages.dispatch({ type: "country", country });
          setChoosing(false);
        }}
      />
    </>
  );
}
