import { useState } from "react";
import { Image, StyleSheet, View } from "react-native";
import { palette as c, Icon } from "./ui";

export function ProductImage({
  uri,
  large = false,
}: {
  uri: string | undefined;
  large?: boolean;
}) {
  const [loaded, setLoaded] = useState<string>();
  const ready = !!uri && loaded === uri;
  return (
    <View
      style={large ? styles.large : styles.tile}
      accessible={false}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      {!ready && <Icon name="bag" size={large ? 40 : 30} color="#949C9B" />}
      {uri && (
        <Image
          key={uri}
          source={{ uri }}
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
    borderRadius: 12,
    overflow: "hidden",
    backgroundColor: c.tile,
    alignItems: "center",
    justifyContent: "center",
  },
  inset: { position: "absolute", top: 8, right: 8, bottom: 28, left: 8 },
  loading: { opacity: 0 },
});
