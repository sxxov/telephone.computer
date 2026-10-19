/**
 * iOS: the system's layout margin at a window width, in points. The large
 * title, an inset grouped form's cards and the rows inside a card all start
 * this far in: 16 on most iPhones and 20 on the widest (the Plus and Max
 * sizes, 414 points and wider), as UIKit's minimum layout margins give them.
 * A hosted React Native view inside a form uses it to take the width its row
 * really has (`FormCustom`), and plain first-run content to line up with the
 * large title.
 */
export function iosLayoutMargin(windowWidth: number): number {
  return windowWidth >= WIDE_PHONE ? WIDE_MARGIN : MARGIN;
}

const WIDE_PHONE = 414;
const MARGIN = 16;
const WIDE_MARGIN = 20;
