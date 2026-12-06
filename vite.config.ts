import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { localShare } from './scripts/local-share.mjs'

export default defineConfig({
  plugins: [react(), localShare()],
  build: {
    outDir: 'build',
    rollupOptions: { output: { assetFileNames: asset => asset.names.some(name => name === 'eng.traineddata.gz')
      ? 'assets/ocr/eng.traineddata.gz'
      : 'assets/[name]-[hash][extname]' } },
  },
})
