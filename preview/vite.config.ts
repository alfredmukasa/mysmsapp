import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

/** `npm run preview:account` opens the account design with sample data; no server or sign-in needed. */
export default defineConfig({ root: import.meta.dirname, base: './', plugins: [react()], build: { outDir: '../build-preview', emptyOutDir: true } });
