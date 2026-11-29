import { defineConfig } from "vite";

export default defineConfig({
  build: {
    emptyOutDir: true,
    outDir: "../dist",
  },
  clearScreen: false,
  root: "src",
  server: {
    port: 1420,
    strictPort: true,
  },
});
