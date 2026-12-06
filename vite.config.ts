import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { localShare } from './scripts/local-share.mjs'

export default defineConfig({
  plugins: [react(), localShare()],
  build: { outDir: 'build' },
})
