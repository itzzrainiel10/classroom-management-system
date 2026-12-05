import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

/**
 * The admin website lives under /admin/ so it can share ONE address with the instructor website:
 * on Vercel the instructor website passes every /admin/… request on to this one (instructor-web/vercel.json).
 * The build goes to dist/admin/, so its files are served at /admin/… here too.
 */
export default defineConfig({
  base: '/admin/',
  plugins: [react()],
  server: { port: 5173, strictPort: true },
  build: { outDir: 'dist/admin', emptyOutDir: true },
});
