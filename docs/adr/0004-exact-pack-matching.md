# 0004 Compare exact packs only

**State:** in use.

**Problem.** "Milk 500 ml" and "Milk 1 L" are not the same purchase, and neither are two milks with nearly the same name. A comparison that mixes them invents a saving.

**Choice.** Two offers share a row only if name and variant are the same text, ignoring capitals and spaces, and the pack is the same ([`shopping.ts`](../../apps/mobile/shopping.ts), [`search.ts`](../../apps/mobile/search.ts)). The [catalog](../catalog.md) uses one product number per exact product and pack. Different sizes are compared by unit price, and only within weight, volume or pieces.

**Turned down**

- _Matching by similar names._ It joins toned with full-cream milk. Nobody notices until they have paid.
- _Letting an AI decide._ An optional helper can suggest that two titles are the same product. The user sees both titles and packs and confirms. It is off unless an API with a key is set up.

**Cost.** The same product can appear in two rows because two stores spell it differently, so a real saving can be missed.

**We would change it if** stores showed barcodes. A shared barcode is better proof than a name.
