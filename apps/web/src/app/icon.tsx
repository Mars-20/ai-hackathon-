import { ImageResponse } from "next/og";

// Favicon: brand gradient tile with the Validation Copilot initial.
export const size = { width: 64, height: 64 };
export const contentType = "image/png";

export default function Icon() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          borderRadius: 14,
          background: "linear-gradient(135deg, #5c7cfa, #7950f2)",
          color: "white",
          fontSize: 36,
          fontWeight: 900,
        }}
      >
        V
      </div>
    ),
    { ...size }
  );
}
