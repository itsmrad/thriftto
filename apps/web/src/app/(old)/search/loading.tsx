export function Checking() {
  return (
    <>
      <p role="status" className="muted loading-note">
        Checking prices…
      </p>
      <div className="grid" aria-hidden="true">
        {Array.from({ length: 12 }, (_, index) => `bone-${index}`).map((id) => (
          <div className="card bone" key={id}>
            <div className="tile" />
            <span className="skel w45" />
            <span className="skel w90" />
            <span className="skel w70" />
          </div>
        ))}
      </div>
    </>
  );
}

export default function Loading() {
  return (
    <main className="wrap">
      <Checking />
    </main>
  );
}
