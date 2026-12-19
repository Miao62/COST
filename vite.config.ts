import {resolve} from 'node:path'
import {normalizePath} from 'vite'
import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import {viteSingleFile} from 'vite-plugin-singlefile'
export default defineConfig({
  base:'./', plugins:[react(),viteSingleFile()],
  // Offline copies and desktop test profiles are outputs, even when they contain HTML.
  optimizeDeps:{entries:['index.html']},
  server:{watch:{ignored:[normalizePath(resolve('.cache'))+'/**']}},
  build:{target:'es2022',assetsInlineLimit:50_000_000,cssCodeSplit:false},
  test:{pool:'threads',include:['src/**/*.test.ts','tests/**/*.test.ts'],maxWorkers:4}
})
