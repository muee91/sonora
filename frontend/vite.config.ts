import path from 'node:path'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  build: {
    rollupOptions: {
      output: {
        // Keep the audited remote filename without pulling shared desktop helpers
        // (and consequently the entire mobile UI) into one manual chunk.
        chunkFileNames: chunk => chunk.facadeModuleId?.endsWith('/remote/RemoteApp.tsx')
          ? 'assets/remote-[hash].js' : 'assets/[name]-[hash].js',
        manualChunks(id) {
          if (id.includes('vite/preload-helper')) return 'preload'
          if (id.includes('/src/lib/copy.ts')) return 'copy'
          if (!id.includes('node_modules')) return undefined
          if (id.includes('abcjs')) return 'abcjs'
          if (id.includes('framer-motion') || id.includes('motion-dom') || id.includes('motion-utils')) return 'motion'
          if (id.includes('lucide-react')) return 'icons'
          if (id.includes('react-dom') || id.includes('/react/') || id.includes('scheduler')) return 'react-vendor'
          return 'vendor'
        },
      },
    },
  },
  server: {
    port: 5173,
    strictPort: false,
    proxy: (() => {
      const target = process.env.VITE_API_TARGET || 'http://127.0.0.1:8788'
      return {
        '/api': target,
        '/demo_audio': target,
        '/workspace_audio': target,
      }
    })(),
  },
})
