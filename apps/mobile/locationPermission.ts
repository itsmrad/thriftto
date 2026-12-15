import { requestForegroundPermissionsAsync } from "expo-location";

export async function permit() {
  return (await requestForegroundPermissionsAsync()).granted;
}
