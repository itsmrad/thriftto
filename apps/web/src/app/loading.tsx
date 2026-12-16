export default function Loading() {
  return (
    <main className="wrap">
      <p role="status">Checking prices…</p>
      <div className="grid" aria-hidden="true">
        <div className="panel skeleton" />
        <div className="panel skeleton" />
        <div className="panel skeleton" />
      </div>
    </main>
  );
}
