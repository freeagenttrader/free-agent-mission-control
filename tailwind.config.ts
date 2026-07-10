import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        // Free Agent Trader — Agency Command palette (matches the Academy)
        void: "#04090F",        // page background (deep navy-black)
        panel: "#071322",       // cards/panels
        panel2: "#0B1D33",      // elevated panels / inputs
        line: "#14324D",        // borders (steel blue)
        intel: "#2DD4F0",       // PRIMARY cyan — HUD chrome, links, info
        mission: "#2EE6A8",     // approve / go / positive
        amber: "#FFB640",       // warnings, streaks, rewards
        danger: "#FF5470",      // reject / block / kill switch
        luna: "#9D8CFF",        // Luna violet
        ink: "#EAF6FF",         // primary text
        muted: "#7E97AD",       // secondary text
      },
      fontFamily: {
        display: ["\"Chakra Petch\"", "Inter", "system-ui", "sans-serif"],
        body: ["Inter", "system-ui", "sans-serif"],
        mono: ["\"JetBrains Mono\"", "ui-monospace", "monospace"],
      },
      boxShadow: {
        glow: "0 0 24px rgba(46, 230, 168, 0.15)",
        "glow-cyan": "0 0 28px rgba(45, 212, 240, 0.16)",
        "glow-danger": "0 0 24px rgba(255, 84, 112, 0.15)",
        "glow-luna": "0 0 24px rgba(157, 140, 255, 0.18)",
        "glow-amber": "0 0 20px rgba(255, 182, 64, 0.15)",
      },
      letterSpacing: {
        hud: "0.18em",
        wide2: "0.35em",
      },
      animation: {
        "pulse-slow": "pulse 3s cubic-bezier(0.4, 0, 0.6, 1) infinite",
        blink: "blink 1.6s steps(1) infinite",
      },
      keyframes: {
        blink: { "0%, 60%": { opacity: "1" }, "61%, 100%": { opacity: "0.25" } },
      },
    },
  },
  plugins: [],
};
export default config;
