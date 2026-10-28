import { useEffect, useRef, useState } from "react";
import { systemTimers, type Timers } from "../../timers";

/**
 * A strip that is going: how long it is held after its reply has ended so it can go back into the field, a little
 * longer than the effects spring takes to settle (`ReplyStrip`'s exit).
 */
const LEAVE_MS = 220;

/**
 * Whether the reply's strip is still going after it stopped being shown (OWN-2: it goes back into the field, never
 * vanishing in one frame): true for `LEAVE_MS` after a holdable strip (not the reply sheet, which has its own way
 * out) stopped being shown. The caller keeps the element it last drew and draws it as leaving meanwhile. It is true
 * from the render in which the strip stops, not a render later, so the strip never blinks out between the two.
 */
export function useLeaving(
  present: boolean,
  holdable: boolean,
  timers: r<Timers> = systemTimers,
): boolean {
  const held = useRef(false);
  const [expired, setExpired] = useState(false);
  if (present) held.current = holdable;
  useEffect(() => {
    if (present) {
      setExpired(false);
      return;
    }
    if (!held.current) return;
    return timers.after(LEAVE_MS, () => {
      held.current = false;
      setExpired(true);
    });
  }, [present, timers]);
  return !present && held.current && !expired;
}
