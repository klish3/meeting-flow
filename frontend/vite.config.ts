import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import { fileURLToPath } from 'node:url'

// The demo transcripts and seed live in ../shared (single source of truth for
// both back ends). They are imported with `?raw` / JSON imports, so Vite must
// be allowed to read outside the frontend folder.
const sharedDir = fileURLToPath(new URL('../shared', import.meta.url))

export default defineConfig({
  plugins: [vue()],
  resolve: { alias: { '@shared': sharedDir } },
  server: {
    port: 5173,
    strictPort: true,
    fs: { allow: ['.', sharedDir] },
  },
})
