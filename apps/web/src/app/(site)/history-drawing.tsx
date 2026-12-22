/* The design's drawing of a price history: no product, no store, no price. Each pair is
   [day, height]; a step of more than two days is a stretch nobody looked. */
const points = [
  [0, 50],
  [2, 50],
  [4, 46],
  [6, 46],
  [8, 43],
  [10, 43],
  [17, 42],
  [19, 38],
  [21, 33],
  [23, 29],
  [25, 29],
  [27, 34],
  [29, 36],
  [38, 36],
  [40, 34],
  [42, 34],
  [44, 32],
  [46, 32],
  [48, 31],
  [49, 31],
] as const;

const x = (day: number) => day * 10;
const y = (height: number) => 40 + ((50 - height) / 30) * 230;

const steps = points.slice(1).map((to, i) => [points[i] ?? to, to] as const);
const gaps = steps.filter(([[a], [b]]) => b - a > 2);
const line = steps
  .filter(([[a], [b]]) => b - a <= 2)
  .map(([[a, p], [b, q]]) => `M${x(a)} ${y(p)}L${x(b)} ${y(q)}`)
  .join("");
/** Zero-length strokes with round ends stay round however the drawing is stretched. */
const dot = ([day, height]: readonly [number, number]) =>
  `M${x(day)} ${y(height)}h0`;
const low = points.reduce<readonly [number, number]>(
  (a, b) => (b[1] < a[1] ? b : a),
  points[0],
);
const at = (value: number, of: number) => `${(value / of) * 100}%`;

export function HistoryDrawing() {
  return (
    <figure className="drawing">
      <div
        className="plot"
        role="img"
        aria-label="A drawing of a price history: a line that falls and then rises a little, with two stretches marked Not seen and the lowest point ringed."
      >
        <svg
          viewBox="0 0 490 300"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <path
            className="grid"
            d={[20, 30, 40, 50].map((v) => `M0 ${y(v)}H490`).join("")}
          />
          <path
            className="unseen"
            d={gaps.map(([[a], [b]]) => `M${x(a) + 8} 16H${x(b) - 8}`).join("")}
          />
          <path className="line" d={line} />
          <path className="ring" d={dot(low)} />
          <path className="hole" d={dot(low)} />
          <path className="dots" d={points.map(dot).join("")} />
        </svg>
        {gaps.map(([[a], [b]]) => (
          <span
            key={a}
            className="above"
            style={{ left: at((x(a) + x(b)) / 2, 490), top: at(16, 300) }}
          >
            Not seen
          </span>
        ))}
        <span
          className="below"
          style={{ left: at(x(low[0]), 490), top: at(y(low[1]), 300) }}
        >
          Lowest seen
        </span>
      </div>
      <p className="axis" aria-hidden="true">
        <span>Weeks ago</span>
        <span>Today</span>
      </p>
      <figcaption>A drawing, not a real product or price</figcaption>
    </figure>
  );
}
