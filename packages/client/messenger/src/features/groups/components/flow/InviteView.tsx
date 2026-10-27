import { FlowPage } from "../../../../ui";
import { stepOf } from "../../steps";
import { INVITE_TITLE } from "../../text";
import {
  InviteSections,
  type InviteSectionsProps,
} from "../invite/InviteSections";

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
 * Step 3, the invite page (C137), a flow page of native groups: the
 * addresses to invite, which go out when the Space is made, and the invite
 * link, shared now through the system share sheet. Skip is the bar's text
 * action and Continue the primary; both go on to the plan.
 */
export function InviteView(props: r<InviteViewProps>) {
  return (
    <FlowPage
      title={INVITE_TITLE}
      step={stepOf("invite")}
      form
      skip={{ onPress: props.onSkip }}
      action={{ primary: { label: "Continue", onPress: props.onContinue } }}
    >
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
    </FlowPage>
  );
}
