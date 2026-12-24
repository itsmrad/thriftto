import { registerRootComponent } from "expo";

import App from "./App";
import { shoppingOn } from "./shop/index";
import { LookScreen } from "./shop/LookScreen";

// The kit stands for the whole app: beside it the Grocery tab would load store pages by itself.
registerRootComponent(shoppingOn ? LookScreen : App);
