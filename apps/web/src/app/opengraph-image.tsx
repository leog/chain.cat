import { ImageResponse } from "next/og";

export const alt = "Chain. Between email and chat.";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default function Image() {
  return new ImageResponse(
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        flexDirection: "column",
        justifyContent: "space-between",
        padding: 80,
        background: "#0a0a0a",
        color: "#fafafa",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 24, fontSize: 48, fontWeight: 600 }}>
        <svg viewBox="0 0 24 24" width="64" height="64">
          <path fill="#fafafa" fillRule="evenodd" d="M2 2h13v13H2z M9 9h13v13H9z" />
        </svg>
        Chain
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 24 }}>
        <div style={{ fontSize: 96, fontWeight: 600, letterSpacing: -4 }}>Between email and chat.</div>
        <div style={{ fontSize: 36, color: "#a1a1a1" }}>
          Every reply is a link. It is always clear whose turn it is. Every chain ends.
        </div>
      </div>
      <div style={{ fontSize: 32, color: "#a1a1a1" }}>chain.cat</div>
    </div>,
    size,
  );
}
