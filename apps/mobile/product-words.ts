/**
 * Words for what a product comes in, in lower case and the singular, with the kind of container each one names.
 * "" names none: a "pack" can be anything. Two different kinds are two different products, such as milk that is kept
 * cold in a pouch and milk that isn't in a tetra pack.
 */
export const CONTAINERS: Readonly<Record<string, string>> = {
  pack: "",
  pak: "",
  tetra: "tetra",
  brick: "tetra",
  pouch: "pouch",
  carton: "carton",
  bottle: "bottle",
  box: "box",
  packet: "packet",
};

/** One word written in two ways, in lower case. Words that only mean about the same, such as curd and dahi, are none. */
export const SPELLINGS: Readonly<Record<string, string>> = {
  tetrapack: "tetra",
  tetrapak: "tetra",
  pkt: "packet",
  homogenized: "homogenised",
  pasteurized: "pasteurised",
  standardized: "standardised",
  sterilized: "sterilised",
  flavored: "flavoured",
  yoghurt: "yogurt",
  fiber: "fibre",
};
