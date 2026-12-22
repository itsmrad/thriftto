/* The only place that names the picture files. Drawings are in public/art, app screens in
   public/shots: replacing a file of the same name changes the picture everywhere. */

export const modes = {
  groceries: "Groceries",
  food: "Food delivery",
  shopping: "Shopping",
  rides: "Rides",
} as const;
export type Mode = keyof typeof modes;

/** A mode's drawing. Always beside its name, so it says nothing on its own. */
export function Art({ id }: { id: Mode }) {
  return (
    <img
      className="art"
      src={`/art/${id}.svg`}
      alt=""
      width={320}
      height={212}
    />
  );
}

/** An app screen in a phone, light or dark, with what it is said above it. */
export function Shot({
  id,
  alt,
  note,
  first,
}: {
  id: "home" | "groceries" | "compare" | "history" | "rides";
  alt: string;
  note: string;
  /** The page's first picture: loaded at once, and left out where CSS hides it. */
  first?: boolean;
}) {
  return (
    <figure className={`shot ${id}`}>
      <figcaption>{note}</figcaption>
      <div className="phone">
        <picture>
          {first && (
            <source
              media="(max-width: 61.99em)"
              srcSet="data:image/gif;base64,R0lGODlhAQABAAAAACw="
            />
          )}
          <source
            media="(prefers-color-scheme: dark)"
            srcSet={`/shots/${id}-dark.webp`}
          />
          <img
            src={`/shots/${id}-light.webp`}
            alt={alt}
            width={390}
            height={844}
            loading={first ? "eager" : "lazy"}
          />
        </picture>
      </div>
    </figure>
  );
}
