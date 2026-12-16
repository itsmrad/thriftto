import { useState } from "react";
import { Image, StyleSheet, View } from "react-native";
import { Icon } from "./ui";

export function ProductImage({ uri }: { uri: string | undefined }) {
  const [loaded, setLoaded] = useState<string>();
  const ready = !!uri && loaded === uri;
  return (
    <View
      style={styles.tile}
      accessible={false}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      {!ready && <Icon name="bag" size={30} color="#949C9B" />}
      {uri && (
        <Image
          key={uri}
          source={{ uri }}
          style={[StyleSheet.absoluteFill, !ready && styles.loading]}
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
  loading: { opacity: 0 },
});
