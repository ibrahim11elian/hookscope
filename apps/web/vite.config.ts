import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const apiTarget = process.env.HOOKSCOPE_API_PROXY ?? 'http://localhost:4000';

export default defineConfig({
  plugins: [react()],
  server: {
    port: Number(process.env.PORT ?? 5173),
    // '^/i/' and not '/i': a bare prefix would also send /inbox/… page loads to the API.
    proxy: { '/api': apiTarget, '^/i/': apiTarget },
  },
});
