import {
  type ComponentProps,
  createElement as h,
  useEffect,
  useState,
} from "react";
import { BackHandler, View } from "react-native";
import type * as modes from "../shell/modes.ts";

export const shoppingOn = true;
export const ridesOn = true;
export { groceryOf, RidesSoon, ridesSoon } from "../shell/modes.ts";

/** A made-up mode. A test finds its props by the testID, and can open a page in it that Back closes. */
function Mode({ testID, ...props }: { testID: string; active: boolean }) {
  const [page, openPage] = useState(false);
  useEffect(() => {
    if (!props.active || !page) return;
    const back = BackHandler.addEventListener("hardwareBackPress", () => {
      openPage(false);
      return true;
    });
    return () => back.remove();
  }, [props.active, page]);
  return h(View, { testID, page, openPage, ...props } as object);
}
export const Shopping = (props: ComponentProps<typeof modes.Shopping>) =>
  h(Mode, { testID: "shop", ...props });
export const Rides = (props: ComponentProps<typeof modes.Rides>) =>
  h(Mode, { testID: "rides", ...props });
