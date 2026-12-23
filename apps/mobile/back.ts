import { useEffect, useEffectEvent, useRef } from "react";
import { Alert, BackHandler } from "react-native";

/**
 * Android's Back on the main screen; an iPhone never calls it. Sheets, the map, the cart and
 * store pages are Modals, so Android gives them Back first and they close themselves.
 */
export function useBack(
  atHome: boolean,
  settingUp: boolean,
  goHome: () => void,
  /** Another tab is in front: Back is not for this screen. */
  behind = false,
) {
  const asked = useRef(0);
  const press = useEffectEvent(() => {
    if (behind) return false;
    if (!atHome) {
      goHome();
      return true;
    }
    if (!settingUp) return false;
    // A second press can come before Android shows the first question.
    if (Date.now() - asked.current < 1000) return true;
    asked.current = Date.now();
    Alert.alert(
      "Stores are still being set up",
      "If you leave now, set-up pauses until you come back.",
      [
        { text: "Stay", style: "cancel" },
        { text: "Leave", onPress: BackHandler.exitApp },
      ],
      { cancelable: true },
    );
    return true;
  });
  useEffect(() => {
    const back = BackHandler.addEventListener("hardwareBackPress", () =>
      press(),
    );
    return () => back.remove();
  }, []);
}
