import { defineConfig, type ViteDevServer, type PreviewServer } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

const base = '/mana-nela-siri/'
// Keep the canonical owner path reachable under the existing storefront asset base.
function ownerRoute(server: ViteDevServer | PreviewServer) {
  server.middlewares.use((request, _response, next) => {
    if (request.url && /^\/admin(?:[/?]|$)/.test(request.url))
      request.url = base + request.url.slice(1)
    next()
  })
}
export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    {
      name: 'owner-route',
      configureServer: ownerRoute,
      configurePreviewServer: ownerRoute,
    },
  ],
  base,
})
