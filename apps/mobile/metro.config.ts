import { getDefaultConfig } from "expo/metro-config";
import "./scripts/bundle-capture.mjs";

export default getDefaultConfig(import.meta.dirname);
