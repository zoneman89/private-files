import path from "node:path";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";
import { readFileSync } from "node:fs";

// heavy engines live in versioned folders (public/vendor/<engine>-<version>/, see copy-vendor.sh)
const ver = (pkg: string) => JSON.parse(readFileSync(`node_modules/${pkg}/package.json`, "utf8")).version;

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: { alias: { "@": path.resolve(__dirname, "./src") } },
  base: "./",
  define: {
    __OCR_DIR__: JSON.stringify(`vendor/ocr-${ver("tesseract.js")}`),
    __OFFICE_DIR__: JSON.stringify(`vendor/office-${ver("@matbee/libreoffice-converter")}`),
  },
  build: { outDir: "dist", emptyOutDir: true, sourcemap: false, modulePreload: { polyfill: false } },
});
