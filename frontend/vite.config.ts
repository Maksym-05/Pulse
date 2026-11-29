import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// `npm run dev` proxies the API to the Python server on :8000.
// `npm run build` writes the bundle straight into the backend, which serves it.
export default defineConfig({
  plugins: [react()],
  server: { port: 5173, proxy: { "/api": "http://127.0.0.1:8000" } },
  build: { outDir: "../backend/pulse/static", emptyOutDir: true, assetsDir: "assets" },
});
