import { useRouter } from "expo-router";
import { useFirstRunActive } from "../../auth/api";
import { pathAfter } from "../../auth/first-run";
import {
  MetaBusyPage,
  MetaEndedPage,
  MetaIntroPage,
  MetaLinkedPage,
  MetaWorkingPage,
} from "../components/MetaPages";
import { MetaSignInWindow } from "../components/MetaSignInWindow";
import { linkingAvailable } from "../meta-availability";
import { metaCopy } from "../meta-copy";
import { metaLogin, useMetaLogin } from "../meta";
import type { MetaNetwork } from "../meta-login";
import { metaStage } from "../meta-stage";

/**
 * FTUE06 and FTUE07, linking Instagram or Messenger: what signing in does,
 * then the provider's own login page in a window, then the result. The sign-in
 * runs in the connector on this phone and goes on when the screen is left.
 */
export function MetaLinkScreen(props: r<{ network: MetaNetwork }>) {
  const { network } = props;
  const router = useRouter();
  const login = useMetaLogin();
  const firstRun = useFirstRunActive();
  const copy = metaCopy(network);
  const stage = metaStage(login, network);
  // The system's back serves; opened on its own as its stack's first page, the page adds one (FlowPage `opened`).
  const back = { opened: true };
  const leave = () => {
    metaLogin.reset();
    router.back();
  };
  switch (stage.kind) {
    case "intro":
      return (
        <MetaIntroPage
          {...back}
          copy={copy}
          available={linkingAvailable(network)}
          busy={login.busy}
          onStart={() => void metaLogin.start(network)}
        />
      );
    case "working":
      return (
        <MetaWorkingPage
          {...back}
          copy={copy}
          onCancel={() => void metaLogin.cancel()}
        />
      );
    case "web":
      return (
        <MetaSignInWindow
          copy={copy}
          step={stage.step}
          busy={login.busy}
          error={login.error}
          onFinish={() => void metaLogin.finish()}
          onCancel={() => void metaLogin.cancel()}
        />
      );
    case "linked":
      return (
        <MetaLinkedPage
          copy={copy}
          network={network}
          firstRun={firstRun}
          onContinue={() => {
            metaLogin.reset();
            if (firstRun) router.push(pathAfter("link-apps"));
            else router.back();
          }}
          onLinkAnother={leave}
        />
      );
    case "ended":
      return (
        <MetaEndedPage
          {...back}
          copy={copy}
          message={stage.message}
          onRetry={() => {
            metaLogin.reset();
            void metaLogin.start(network);
          }}
        />
      );
    case "other":
      return <MetaBusyPage {...back} copy={copy} onLeave={leave} />;
  }
}
