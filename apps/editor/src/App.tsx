import { SCHEMA_VERSION } from "@repo/schema";

export function App() {
  return (
    <main style={{ fontFamily: "system-ui", padding: 24 }}>
      <h1>visual-editor</h1>
      <p>schema v{SCHEMA_VERSION} · 画布待接入</p>
      <div
        style={{
          aspectRatio: "16 / 9",
          maxWidth: 960,
          background: "#0f172a",
          borderRadius: 8,
        }}
      />
    </main>
  );
}
