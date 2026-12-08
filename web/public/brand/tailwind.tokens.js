// Nibbl brand tokens for Tailwind CSS (v3 config; for v4 see tailwind-theme.css).
// Usage: const nibbl = require('./tailwind.tokens.js'); module.exports = { theme: { extend: nibbl } }
module.exports = {
  colors: {
    midnight: '#0B1F33',
    'scan-blue': '#2E5BFF',
    paper: '#F6F8FB',
    mist: '#DCE4EE',
    'signal-lime': '#C8F34D',
    slate: '#5B6B7F',
    alert: '#D7263D', // proposed functional colour
  },
  fontFamily: {
    heading: ["'Plus Jakarta Sans'", "'Inter'", 'system-ui', 'sans-serif'],
    sans: ["'Inter'", 'system-ui', 'sans-serif'],
    mono: ["'JetBrains Mono'", 'ui-monospace', 'monospace'],
  },
  fontSize: {
    'display': ['4.5rem', { lineHeight: '4.75rem', letterSpacing: '-0.035em', fontWeight: '800' }],
    'h1': ['3.5rem', { lineHeight: '3.75rem', letterSpacing: '-0.03em', fontWeight: '800' }],
    'h2': ['2.5rem', { lineHeight: '2.875rem', letterSpacing: '-0.025em', fontWeight: '800' }],
    'h3': ['1.75rem', { lineHeight: '2.125rem', letterSpacing: '-0.02em', fontWeight: '700' }],
    'h4': ['1.25rem', { lineHeight: '1.75rem', letterSpacing: '-0.01em', fontWeight: '700' }],
    'body-lg': ['1.25rem', { lineHeight: '2rem', letterSpacing: '0em', fontWeight: '400' }],
    'body': ['1rem', { lineHeight: '1.625rem', letterSpacing: '0em', fontWeight: '400' }],
    'small': ['0.875rem', { lineHeight: '1.375rem', letterSpacing: '0em', fontWeight: '500' }],
    'caption': ['0.75rem', { lineHeight: '1rem', letterSpacing: '0.01em', fontWeight: '500' }],
    'label': ['0.75rem', { lineHeight: '1rem', letterSpacing: '0.08em', fontWeight: '700' }],
    'code': ['0.875rem', { lineHeight: '1.375rem', letterSpacing: '0em', fontWeight: '500' }],
  },
  borderRadius: { sm: '8px', md: '12px', lg: '20px', xl: '28px' },
};
