import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'

export default defineConfig(({ mode }) => { const env = loadEnv(mode, import.meta.dirname); return {
  base: './',
  define: { __BUILD__: JSON.stringify(new Date().toLocaleString('he-IL', { timeZone: 'Asia/Jerusalem', dateStyle: 'short', timeStyle: 'short' })) },
  plugins: [
    react(),
    // GitHub Pages מגיש את שורש המאגר: קובץ המקור מפנה ל-docs, והקובץ הבנוי לא
    { name: 'to-docs', transformIndexHtml: (html) => html.replace(/\s*<script id="to-docs">.*?<\/script>/, '') },
    // רק קוד של האתר עצמו רץ, ורק מול השרת שלנו. כך גם אם יוכנס טקסט זדוני, הוא לא יכול להריץ קוד או לשלוח מידע החוצה.
    { name: 'csp', apply: 'build', transformIndexHtml: { order: 'post', handler: (html) => {
      const api = new URL(env.VITE_SUPABASE_URL).origin, csp = `default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: ${api}; media-src blob: ${api}; font-src 'self' data: blob:; connect-src 'self' data: blob: ${api} ${api.replace(/^http/, 'ws')}; manifest-src 'self'; frame-src blob:; base-uri 'none'; form-action 'self'; object-src 'none'`
      return html.replace('<meta name="viewport"', `<meta http-equiv="Content-Security-Policy" content="${csp}" />\n    <meta name="referrer" content="no-referrer" />\n    <meta name="viewport"`) } } },
    VitePWA({
      registerType: 'autoUpdate',
      workbox: { globPatterns: ['**/*.{js,css,html,svg,png}', '**/heebo-{hebrew,latin}-*.woff2'], // קוראי המסמכים וההקטנה כבדים, ולכן יורדים רק בשימוש הראשון ונשמרים מאז
        globIgnores: ['push.js', '**/{pdf,aiden0z*,docx-preview,jszip*,src,es}-*.js'], maximumFileSizeToCacheInBytes: 3_000_000,
        runtimeCaching: [{ urlPattern: ({ url, sameOrigin }) => sameOrigin && /\/assets\/.+\.m?js$/.test(url.pathname), handler: 'CacheFirst', options: { cacheName: 'viewers', expiration: { maxEntries: 60 } } }], importScripts: ['push.js'] },
      manifest: {
        name: 'ניהול המחלקה', short_name: 'המחלקה', lang: 'he', dir: 'rtl', display: 'standalone',
        start_url: './', theme_color: '#c8102e', background_color: '#c8102e',
        icons: [192, 512].map((s) => ({ src: `icon-${s}.png`, sizes: `${s}x${s}`, type: 'image/png', purpose: 'any maskable' })),
      },
    }),
  ],
} })
