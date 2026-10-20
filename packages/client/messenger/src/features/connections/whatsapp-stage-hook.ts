import * as Sentry from "@sentry/react-native";
import { useEffect, useReducer } from "react";
import { useNow } from "../../ui/hooks";
import {
  codeView,
  e164,
  initialStage,
  reduceStage,
  requestWhatsAppCode,
  type CodeView,
  type StageAction,
  type StageState,
} from "./whatsapp-stages";
import { useWhatsAppLogin, whatsAppLogin } from "./whatsapp";

export type WhatsAppStages = {
  state: StageState;
  dispatch: (action: r<StageAction>) => void;
  /** The typed number as WhatsApp wants it; null until it is a plausible number. */
  phone: string | null;
  view: CodeView;
  /** Asks for a code: the number page's Continue. */
  request: () => void;
  /** Ends the attempt and asks again ("Get a new code"). */
  renew: () => void;
  /** Ends the attempt, so the code leaves the Live Activity or the window; back goes a stage. */
  back: () => void;
};

/** Runs a request for a code; the stage stops "requesting" when the attempt answers or ends. */
async function run(work: Promise<void>, settle: () => void): Promise<void> {
  try {
    await work;
  } catch (error) {
    if (!(error instanceof Error)) throw error;
    Sentry.captureException(error);
  } finally {
    settle();
  }
}

/** The WhatsApp link's stages over the login that outlives the screen. */
export function useWhatsAppStages(): WhatsAppStages {
  const [state, dispatch] = useReducer(reduceStage, initialStage);
  const login = useWhatsAppLogin();
  const phone = e164(state.country, state.national);
  const now = useNow(state.stage === "code");
  const settle = () => dispatch({ type: "settled" });
  // Leaving the screen ends an attempt still waiting for its code, so the code
  // does not stay in the Live Activity or the window.
  useEffect(
    () => () => {
      void whatsAppLogin.cancel();
    },
    [],
  );
  return {
    state,
    dispatch,
    phone,
    view: codeView(login, state.requesting, now),
    request: () => {
      if (phone === null) return;
      dispatch({ type: "request" });
      void run(requestWhatsAppCode(whatsAppLogin, phone), settle);
    },
    renew: () => {
      if (phone === null) return;
      dispatch({ type: "request" });
      void run(
        whatsAppLogin
          .cancel()
          .then(() => requestWhatsAppCode(whatsAppLogin, phone)),
        settle,
      );
    },
    back: () => {
      if (state.stage === "code") void whatsAppLogin.cancel();
      dispatch({ type: "back" });
    },
  };
}
