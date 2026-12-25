# 0004 Compare exact packs only

**State:** in use.

**Problem.** "Milk 500 ml" and "Milk 1 L" are not the same purchase, and neither are two milks with nearly the same name. A comparison that mixes them invents a saving.

**Choice.** Two offers share a row only if the pack is the same and their names have the same words in the same order ([`same-product.ts`](../../apps/mobile/same-product.ts)). Only fixed things are left out of a name: punctuation, a word written twice in a row, the size if it is the pack's, a few spellings, and the container at the end or in brackets ([`product-words.ts`](../../apps/mobile/product-words.ts)). Every other word keeps two offers apart, also one the app doesn't know. So do two different containers, such as a pouch and a tetra pack. An offer that names none joins one that does only if there is a single choice. With any doubt they stay two cards. The [catalog](../catalog.md) uses one product number per exact product and pack. Different sizes are compared by unit price, and only within weight, volume or pieces.

**Turned down**

- _Matching by similar names._ It joins toned with full-cream milk. Nobody notices until they have paid.
- _Letting an AI decide._ An optional helper can suggest that two titles are the same product. The user sees both titles and packs and confirms. It is off unless an API with a key is set up.

**Cost.** The same product can appear in two rows because two stores use other words or another order for it, so a real saving can be missed.

**We would change it if** stores showed barcodes. A shared barcode is better proof than a name.
