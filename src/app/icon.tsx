import { ImageResponse } from "next/og";

// Replaces the default Next.js favicon with the Pushup mark — a
// Pushup cyan rounded square with two dark upward chevrons — matching the
// sidebar logo in `src/components/layout/sidebar.tsx`. Next.js renders
// this at build time and auto-injects <link rel="icon"> into <head>.
//
// This route takes precedence over src/app/favicon.ico, which is the
// Next.js default and can stay on disk harmlessly (or be removed).

export const runtime = "edge";
export const size = { width: 32, height: 32 };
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
          background: "#5bc6d4", // Pushup cyan, as on pushup.grittaai.com
          borderRadius: 9,
        }}
      >
        <svg
          width="22"
          height="22"
          viewBox="0 0 24 24"
          fill="none"
          stroke="#070a12"
          strokeWidth="2.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="m5.5 11.5 6.5-6.5 6.5 6.5" />
          <path d="m5.5 19 6.5-6.5 6.5 6.5" opacity="0.55" />
        </svg>
      </div>
    ),
    { ...size },
  );
}
