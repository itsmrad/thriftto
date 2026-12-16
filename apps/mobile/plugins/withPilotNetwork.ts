import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  AndroidConfig,
  type ConfigPlugin,
  withAndroidManifest,
  withDangerousMod,
} from "expo/config-plugins";

const withPilotNetwork: ConfigPlugin = (config) => {
  if (process.env.EXPO_PUBLIC_PRICES_ENDPOINT !== "http://100.69.234.6:8084")
    return config;

  withAndroidManifest(config, (mod) => {
    const app = AndroidConfig.Manifest.getMainApplicationOrThrow(
      mod.modResults,
    );
    app.$["android:networkSecurityConfig"] = "@xml/pilot_network";
    app.$["android:usesCleartextTraffic"] = "false";
    return mod;
  });
  return withDangerousMod(config, [
    "android",
    async (mod) => {
      const dir = join(
        mod.modRequest.platformProjectRoot,
        "app/src/main/res/xml",
      );
      await mkdir(dir, { recursive: true });
      await writeFile(
        join(dir, "pilot_network.xml"),
        `<network-security-config>
  <base-config cleartextTrafficPermitted="false" />
  <domain-config cleartextTrafficPermitted="true">
    <domain includeSubdomains="false">100.69.234.6</domain>
  </domain-config>
</network-security-config>
`,
      );
      return mod;
    },
  ]);
};

export default withPilotNetwork;
