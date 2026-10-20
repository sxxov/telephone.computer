import { IOS_LAYOUT, screenMargin } from "./layout";

/**
 * @deprecated iOS: the system's layout margin at a window width, in points:
 * the list margin of the layout roles (`theme.layout.screenMargins`), 16 on
 * most iPhones and 20 on the widest (414 points and wider), as UIKit's
 * minimum layout margins give them. A hosted React Native view inside a form
 * uses it to take the width its row really has (`FormCustom`).
 */
export function iosLayoutMargin(windowWidth: number): number {
  return screenMargin(IOS_LAYOUT.screenMargins, windowWidth).list;
}
