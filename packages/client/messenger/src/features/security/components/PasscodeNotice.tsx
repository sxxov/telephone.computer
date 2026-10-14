import { Status } from "../../account/components/Form";
import { useDeviceSecurity } from "../api";
import { passcodeNotice } from "../notice";

/** Warns while the phone has no passcode; renders nothing otherwise. */
export function PasscodeNotice() {
  const notice = passcodeNotice(useDeviceSecurity().data);
  return notice === null ? null : <Status text={notice} />;
}
