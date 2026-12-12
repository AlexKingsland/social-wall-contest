import { resolve } from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// The contest wall: one self-contained IIFE (React + R3F + three bundled in), served as
// /wall.js from public/. Adapted from the CloverKit Social Wall storefront bundle.
export default defineConfig({
  plugins: [react()],
  publicDir: false,
  esbuild: { charset: "ascii" },
  define: { "process.env.NODE_ENV": JSON.stringify("production") },
  build: {
    outDir: resolve(__dirname, "public"),
    emptyOutDir: false,
    sourcemap: false,
    target: "es2020",
    lib: { entry: resolve(__dirname, "wall-src/mount.tsx"), name: "UgmeCanvas", formats: ["iife"], fileName: () => "wall.js" },
  },
});
