import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  AndroidConfig,
  type ConfigPlugin,
  withAndroidManifest,
  withDangerousMod,
} from "expo/config-plugins";

const withPilotNetwork: ConfigPlugin = (config) => {
  const preview =
    process.env.EAS_BUILD_PROFILE === "preview" &&
    process.env.EXPO_PUBLIC_BUILD_PROFILE === "preview" &&
    process.env.EXPO_PUBLIC_PRICES_ENDPOINT === "http://100.69.234.6:8084";

  withAndroidManifest(config, (mod) => {
    const app = AndroidConfig.Manifest.getMainApplicationOrThrow(
      mod.modResults,
    );
    if (preview) app.$["android:networkSecurityConfig"] = "@xml/pilot_network";
    app.$["android:usesCleartextTraffic"] = "false";
    return mod;
  });
  if (!preview) return config;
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
