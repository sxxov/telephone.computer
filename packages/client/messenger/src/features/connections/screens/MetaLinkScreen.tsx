import { useRouter } from "expo-router";
import { useFirstRunActive } from "../../auth/api";
import { pathAfter } from "../../auth/first-run";
import {
  MetaBusyPage,
  MetaEndedPage,
  MetaIntroPage,
  MetaLinkedPage,
  MetaStepPage,
  MetaWorkingPage,
} from "../components/MetaPages";
import { linkingAvailable } from "../meta-availability";
import { metaCopy } from "../meta-copy";
import { metaLogin, useMetaLogin } from "../meta";
import type { MetaNetwork } from "../meta-login";
import { metaStage } from "../meta-stage";

/**
 * FTUE06 and FTUE07, linking Instagram or Messenger: what signing in does,
 * then the steps the source asks for, then the result. The sign-in runs in the
 * connector on this phone and goes on when the screen is left.
 */
export function MetaLinkScreen(props: r<{ network: MetaNetwork }>) {
  const { network } = props;
  const router = useRouter();
  const login = useMetaLogin();
  const firstRun = useFirstRunActive();
  const copy = metaCopy(network);
  const stage = metaStage(login, network);
  const back = router.canGoBack() ? { onBack: () => router.back() } : {};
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
    case "step":
      return (
        <MetaStepPage
          key={stage.step.stepToken}
          {...back}
          copy={copy}
          step={stage.step}
          busy={login.busy}
          error={login.error}
          onSubmit={(values: r<Record<string, string>>) =>
            void metaLogin.submit(values)
          }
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
