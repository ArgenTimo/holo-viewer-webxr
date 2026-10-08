import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// The engine (core/) and three.js (vendor/) are NOT bundled: the page loads them at runtime from the studio server
// (/core, /vendor) through the import map in index.html — the same modules the demo runs, one three.js instance
// (core/sim/xr-sim.js loads its session module by URL and must share it).
const backend = `http://127.0.0.1:${process.env.FX_PORT ?? '8091'}`

export default defineConfig({
  plugins: [react()],
  server: {
    port: Number(process.env.FX_DEV_PORT ?? 5391),
    strictPort: true,
    proxy: {
      '/api': { target: backend, ws: true },
      '/ws': { target: backend.replace('http', 'ws'), ws: true },
      '/__fn': backend, '/core': backend, '/vendor': backend,
    },
  },
})
