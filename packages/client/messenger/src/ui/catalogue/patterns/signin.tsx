import { SignInProviders, Stack, type SignInProvidersProps } from "../../index";
import { NOTHING, Variant, Variants } from "../Demo";

const BOTH: SignInProvidersProps = {
  providers: { apple: true, google: true },
  signingIn: false,
  onChoose: NOTHING,
};

/** The sign-in buttons, one block for the welcome and the sign-in sheet: with the terms, while signing in, and without Google. */
export function SignInProvidersPage() {
  return (
    <Variants>
      <Variant name="With the terms line (the welcome)">
        <Stack padding={{ horizontal: "screenMargin" }}>
          <SignInProviders {...BOTH} legal={{ onOpen: NOTHING }} />
        </Stack>
      </Variant>
      <Variant name="Signing in with the terms line: after 300 ms the wait cross-fades over the terms, in their place, and nothing moves">
        <Stack padding={{ horizontal: "screenMargin" }}>
          <SignInProviders {...BOTH} legal={{ onOpen: NOTHING }} signingIn />
        </Stack>
      </Variant>
      <Variant name="Signing in with no terms line (the sheet): the line's room is held, the wait takes it, the buttons hold">
        <Stack padding={{ horizontal: "screenMargin" }}>
          <SignInProviders {...BOTH} signingIn />
        </Stack>
      </Variant>
      <Variant name="A build without Google (the sign-in sheet)">
        <Stack padding={{ horizontal: "screenMargin" }}>
          <SignInProviders
            {...BOTH}
            providers={{ apple: true, google: false }}
          />
        </Stack>
      </Variant>
    </Variants>
  );
}
