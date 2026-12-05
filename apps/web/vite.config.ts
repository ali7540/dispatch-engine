// Vite dev server proxies /api and /socket.io to the API, so the browser sees one origin:
// the refresh cookie (httpOnly, path /api/v1/auth) just works and there is no CORS in dev.
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, '../../', 'VITE_'); // the repo's single .env
  const api = env['VITE_API_URL'] || 'http://localhost:3000';
  return {
    envDir: '../../',
    plugins: [react(), tailwindcss()],
    server: {
      port: 5173,
      proxy: {
        '/api': { target: api, changeOrigin: true },
        '/socket.io': { target: api, ws: true, changeOrigin: true },
      },
    },
    test: {
      environment: 'jsdom',
      setupFiles: ['./test/setup.ts'],
      include: ['test/**/*.test.{ts,tsx}'],
      // Node ≥ 25 defines its own global localStorage/sessionStorage (undefined without
      // --localstorage-file), which jsdom does not override. Turn it off so tests see
      // jsdom's Storage, like a browser. ERRORS.md E010.
      execArgv: ['--no-experimental-webstorage'],
    },
  };
});
