/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ['./src/renderer/src/**/*.{ts,tsx,html}'],
  theme: {
    extend: {
      colors: {
        base: '#0a0c10',
        surface: '#0f1117',
        elevated: '#161b22',
        hover: '#1c2333',
        border: '#21262d',
        accent: '#58a6ff',
        'accent-dim': '#1f6feb',
        success: '#3fb950',
        warning: '#d29922',
        danger: '#f85149',
        'text-primary': '#e6edf3',
        'text-secondary': '#8b949e',
        'text-muted': '#484f58',
      },
      fontFamily: {
        sans: ['IBM Plex Sans', 'system-ui', 'sans-serif'],
        mono: ['IBM Plex Mono', 'Fira Code', 'monospace'],
      },
    },
  },
  plugins: [],
};
