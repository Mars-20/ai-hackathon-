import { ImageResponse } from "next/og";

// Default social card: title plus promise line on the app background.
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default function OpengraphImage() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          background: "#0b0f1a",
          color: "white",
          padding: 80,
        }}
      >
        <div style={{ fontSize: 64, fontWeight: 900, textAlign: "center" }}>
          Validation Copilot
        </div>
        <div style={{ fontSize: 28, color: "#94a3b8", marginTop: 24, textAlign: "center" }}>
          Stop building the wrong thing. Validate with AI-powered evidence.
        </div>
      </div>
    ),
    { ...size }
  );
}
