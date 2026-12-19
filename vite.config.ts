import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import {viteSingleFile} from 'vite-plugin-singlefile'
export default defineConfig({
  base:'./', plugins:[react(),viteSingleFile()],
  build:{target:'es2022',assetsInlineLimit:50_000_000,cssCodeSplit:false},
  test:{pool:'threads',include:['src/**/*.test.ts','tests/**/*.test.ts'],maxWorkers:4}
})
