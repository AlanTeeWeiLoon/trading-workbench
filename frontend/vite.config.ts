import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    // Bind all interfaces (not just localhost) so the dev server is reachable
    // from a phone over the LAN / Tailscale — with full hot-reload (HMR). Also
    // fixes 127.0.0.1:5173 not working (Vite otherwise binds IPv6 ::1 only).
    host: true,
    // Allow the Tailscale device name — both the bare MagicDNS name (`my-pc`) and
    // any full `*.ts.net` name. IPs and localhost are always allowed, so
    // http://<tailscale-ip>:5173 needs nothing. (Set `true` to allow ANY host if
    // you add more device names — fine for a private dev server on Tailscale/LAN.)
    allowedHosts: ['my-pc', '.ts.net'],
    // /api is proxied SERVER-SIDE to the local backend, so the phone hitting
    // :5173 gets the API too — the backend stays on 127.0.0.1 (no need to expose).
    proxy: { '/api': 'http://127.0.0.1:8000' },
  },
  build: {
    rollupOptions: {
      output: {
        // Split the big, stable vendor libs into their own long-lived chunks so
        // they cache across deploys and don't bloat the entry. (Mermaid is
        // already isolated via its dynamic import in MermaidDiagram.)
        manualChunks(id) {
          // Vite's lazy-import preload helper lives in the entry by default, so
          // every chunk with an import() imports the ENTRY — and the entry's
          // name changes on any page edit (it holds the route map), renaming
          // ~100 untouched chunks and making the phone re-download ~5 MB per
          // deploy. On its own it never changes, so nothing cascades.
          if (id.includes('vite/preload-helper') || id.includes('modulepreload-polyfill')) return 'preload-helper'
          if (!id.includes('node_modules')) return
          if (id.includes('recharts') || id.includes('/d3-') || id.includes('victory-vendor'))
            return 'recharts'
          if (id.includes('/react-dom/') || id.includes('/react/') || id.includes('/scheduler/'))
            return 'react-vendor'
        },
      },
    },
  },
})
