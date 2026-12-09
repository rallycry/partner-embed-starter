import { defineConfig } from "vite"
import react from "@vitejs/plugin-react"
import { resolve } from "node:path"
import { isLocalConnectionRequest } from "./server/localConnection"

export default defineConfig({
  plugins: [react(), {
    name: "local-connection-only",
    configureServer(server) {
      server.middlewares.use("/api/connection", (req, res, next) => {
        if (req.method === "POST" || req.method === "DELETE") {
          const headers = new Headers()
          for (const [name, value] of Object.entries(req.headers)) {
            if (value !== undefined) headers.set(name, Array.isArray(value) ? value.join(", ") : value)
          }
          if (!isLocalConnectionRequest(req.socket.remoteAddress, headers)) {
            res.writeHead(403, { "Content-Type": "application/json" })
            res.end(JSON.stringify({ error: "Change the connection from the local starter only." }))
            return
          }
        }
        next()
      })
    },
  }],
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
        changeOrigin: false,
        xfwd: false,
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
