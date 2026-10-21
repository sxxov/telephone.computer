import type { AuthProvider } from "@common/contracts/http/auth";
import { BrandPage, SignInProviders } from "../../../ui";
import type { LegalPage } from "../legal";

type WelcomePageProps = {
  /** Which providers this build can sign in with. */
  providers: { apple: boolean; google: boolean };
  /** A sign-in is under way: the buttons wait and the wait is shown. */
  signingIn: boolean;
  onChoose: (provider: AuthProvider) => void;
  onLegal: (page: LegalPage) => void;
};

/**
 * The page of FTUE01, the welcome (C137): no bar, the logo with its wordmark
 * in the middle of the page, and at its foot the terms line with its two
 * pages as links over the providers' own sign-in buttons, the block the
 * sign-in sheet shares (DC-29). No email or password is asked.
 */
export function WelcomePage(props: r<WelcomePageProps>) {
  return (
    <BrandPage>
      <SignInProviders
        providers={props.providers}
        signingIn={props.signingIn}
        onChoose={props.onChoose}
        legal={{ onOpen: props.onLegal }}
      />
    </BrandPage>
  );
}
