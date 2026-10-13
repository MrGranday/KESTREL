import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Studio dev server binds loopback only; production assets are static files
// served behind the platform edge (CSP headers set there, DESIGN_SYSTEM §12).
export default defineConfig({
  plugins: [react()],
  server: {
    host: "127.0.0.1",
    port: 5173,
  },
  build: {
    outDir: "dist",
    sourcemap: false,
  },
});
