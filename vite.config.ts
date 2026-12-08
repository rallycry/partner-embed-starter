import { defineConfig } from "vite"
import react from "@vitejs/plugin-react"
import { resolve } from "node:path"

export default defineConfig({
  plugins: [react()],
  server: {
    host: "0.0.0.0",
    port: 4300,
    allowedHosts: true,
    proxy: {
      "/partner-oauth": {
        target: "http://127.0.0.1:4301",
        changeOrigin: true,
        xfwd: true,
      },
      "/api": {
        target: "http://127.0.0.1:4301",
        changeOrigin: true,
        xfwd: true,
      },
    },
  },
  build: {
    outDir: "dist",
    rollupOptions: {
      input: {
        main: resolve(import.meta.dirname, "index.html"),
      },
    },
  },
})
