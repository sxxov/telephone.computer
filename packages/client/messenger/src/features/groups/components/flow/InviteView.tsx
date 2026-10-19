import { FormScreen } from "../../../../ui/form/FormScreen";
import {
  InviteSections,
  type InviteSectionsProps,
} from "../invite/InviteSections";
import { StepFrame, StepProgressSection, useFrameBottom } from "./StepFrame";

export type InviteViewProps = Omit<
  InviteSectionsProps,
  "adding" | "linkBusy" | "status" | "onUpgrade" | "footer"
> & {
  onSkip: () => void;
  onContinue: () => void;
};

/** When the flow's invites go out (C137), said under the addresses. */
const FLOW_INVITE_FOOTER =
  "Invites go out when your Space is made. Each person sees theirs in the app when they sign in with that address.";

/**
 * Step 3, the invite page (C137) under the bar's large title: the addresses to invite, which go out when the Space
 * is made, and the invite link, shared now through the system share sheet. Skip is a bar button and Continue the
 * bottom action; both go on to the plan.
 */
export function InviteView(props: r<InviteViewProps>) {
  const bottom = useFrameBottom();
  return (
    <StepFrame
      grouped
      trailing={{ label: "Skip", onPress: props.onSkip }}
      primary={{ label: "Continue", onPress: props.onContinue }}
    >
      <FormScreen grouped bottomInset={bottom}>
        <StepProgressSection step="invite" />
        <InviteSections
          addresses={props.addresses}
          onAdd={props.onAdd}
          onRemove={props.onRemove}
          emailError={props.emailError}
          adding={false}
          footer={FLOW_INVITE_FOOTER}
          onShareLink={props.onShareLink}
          linkBusy={false}
          status=""
          onUpgrade={null}
        />
      </FormScreen>
    </StepFrame>
  );
}
