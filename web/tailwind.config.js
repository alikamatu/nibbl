/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ["./app/**/*.{ts,tsx}", "./components/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        midnight: "#0B1F33",
        scan: "#2E5BFF",
        paper: "#F6F8FB",
        mist: "#DCE4EE",
        lime: "#C8F34D",
        slate: "#5B6B7F",
        alert: "#D7263D",
      },
      fontFamily: {
        heading: ['"Plus Jakarta Sans"', "Inter", "system-ui", "sans-serif"],
        sans: ["Inter", "system-ui", "sans-serif"],
        mono: ['"JetBrains Mono"', "ui-monospace", "monospace"],
      },
      borderRadius: {
        sm: "8px",
        md: "12px",
        lg: "20px",
        xl: "28px",
      },
    },
  },
  plugins: [],
};
