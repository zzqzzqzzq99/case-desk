import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
export default defineConfig({
  plugins: [vue()],
  server: {
    fs: {
      deny: [
        '**/.env*',
        '**/.git/**',
        '**/.local/**',
        '**/backups/**',
        '**/server/**',
        '**/tests/**',
        '**/tools/**',
      ],
    },
    proxy: { '/api': 'http://127.0.0.1:47821' },
  },
})
