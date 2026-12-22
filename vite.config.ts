import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'

export default defineConfig({
  base: './',
  plugins: [
    react(),
    // GitHub Pages מגיש את שורש המאגר: קובץ המקור מפנה ל-docs, והקובץ הבנוי לא
    { name: 'to-docs', transformIndexHtml: (html) => html.replace(/\s*<script id="to-docs">.*?<\/script>/, '') },
    VitePWA({
      registerType: 'autoUpdate',
      workbox: { globPatterns: ['**/*.{js,css,html,svg,png}', '**/heebo-{hebrew,latin}-*.woff2'], // קוראי המסמכים וההקטנה כבדים, ולכן יורדים רק בשימוש הראשון ונשמרים מאז
        globIgnores: ['push.js', '**/{pdf,aiden0z*,docx-preview,jszip*,src,es}-*.js'], maximumFileSizeToCacheInBytes: 3_000_000,
        runtimeCaching: [{ urlPattern: ({ url, sameOrigin }) => sameOrigin && /\/assets\/.+\.m?js$/.test(url.pathname), handler: 'CacheFirst', options: { cacheName: 'viewers', expiration: { maxEntries: 60 } } }], importScripts: ['push.js'] },
      manifest: {
        name: 'ניהול המחלקה', short_name: 'המחלקה', lang: 'he', dir: 'rtl', display: 'standalone',
        start_url: './', theme_color: '#c8102e', background_color: '#ffffff',
        icons: [192, 512].map((s) => ({ src: `icon-${s}.png`, sizes: `${s}x${s}`, type: 'image/png', purpose: 'any maskable' })),
      },
    }),
  ],
})
