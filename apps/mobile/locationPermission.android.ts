import { PermissionsAndroid } from "react-native";

export async function permit() {
  const permission = await PermissionsAndroid.request(
    PermissionsAndroid.PERMISSIONS.ACCESS_COARSE_LOCATION,
  );
  return permission === PermissionsAndroid.RESULTS.GRANTED;
}
