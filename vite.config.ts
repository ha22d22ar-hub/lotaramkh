import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'

export default defineConfig({
  base: './',
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      workbox: { globPatterns: ['**/*.{js,css,html,svg,png}', '**/heebo-{hebrew,latin}-*.woff2'], globIgnores: ['push.js'], importScripts: ['push.js'] },
      manifest: {
        name: 'ניהול המחלקה', short_name: 'המחלקה', lang: 'he', dir: 'rtl', display: 'standalone',
        start_url: './', theme_color: '#c8102e', background_color: '#ffffff',
        icons: [192, 512].map((s) => ({ src: `icon-${s}.png`, sizes: `${s}x${s}`, type: 'image/png', purpose: 'any maskable' })),
      },
    }),
  ],
})
