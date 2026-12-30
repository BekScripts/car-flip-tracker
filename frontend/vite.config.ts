import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

// In docker-compose.dev.yml the API lives at http://api:8000; outside Docker it is localhost.
const apiTarget = process.env.API_PROXY_TARGET ?? 'http://localhost:8000'

export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      '/api': { target: apiTarget, changeOrigin: true },
    },
  },
  test: {
    environment: 'jsdom',
    setupFiles: './src/testing-setup.ts',
    // Stylesheets imported as text, for the tests that read them. Other CSS stays left out.
    css: { include: [/\.css\?raw$/] },
  },
})
