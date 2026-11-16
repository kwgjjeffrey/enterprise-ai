import { defineConfig } from 'vite'
import tailwindcss from '@tailwindcss/vite'
export default defineConfig({
  plugins: [tailwindcss()],
  server: { proxy: { '/ui/api': { target: 'http://127.0.0.1:4210' }, '/health': 'http://127.0.0.1:4210' } },
})
