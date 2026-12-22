import { useState } from "react";
import { Image, StyleSheet, View } from "react-native";
import { mediaUrl, type Provider } from "./capture";
import { mock } from "./mock-origin";
import { radius, space } from "./tokens";
import { palette as c, Icon } from "./ui";

export function ProductImage({
  uri: source,
  provider,
  large = false,
  bare = false,
}: {
  uri: string | undefined;
  provider: Provider | undefined;
  large?: boolean;
  bare?: boolean;
}) {
  const [loaded, setLoaded] = useState<string>();
  const uri = mediaUrl(provider, source);
  const ready = !!uri && loaded === uri;
  return (
    <View
      style={
        bare ? [styles.large, styles.bare] : large ? styles.large : styles.tile
      }
      accessible={false}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      {!ready && <Icon name="bag" size={large ? 40 : 30} color="#949C9B" />}
      {uri && (
        <Image
          key={uri}
          source={{ uri: mock ? `${mock}/photo` : uri }}
          style={[
            large ? styles.inset : StyleSheet.absoluteFill,
            !ready && styles.loading,
          ]}
          resizeMode="contain"
          accessible={false}
          accessibilityIgnoresInvertColors
          onLoad={() => setLoaded(uri)}
          onError={() => setLoaded(undefined)}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  tile: {
    width: 68,
    height: 68,
    borderRadius: 14,
    overflow: "hidden",
    backgroundColor: "#fff",
    alignItems: "center",
    justifyContent: "center",
  },
  large: {
    width: "100%",
    aspectRatio: 1,
    borderRadius: radius.m,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: c.tileBorder,
    overflow: "hidden",
    backgroundColor: c.tile,
    alignItems: "center",
    justifyContent: "center",
  },
  bare: { borderRadius: 0, borderWidth: 0 },
  inset: {
    position: "absolute",
    top: space.s,
    right: space.s,
    bottom: space.m,
    left: space.s,
  },
  loading: { opacity: 0 },
});
