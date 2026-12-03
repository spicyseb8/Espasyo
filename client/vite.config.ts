import path from "path";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
  ],

  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
      "lucide-react": path.resolve(
        __dirname,
        "./node_modules/lucide-react/dist/esm/lucide-react.mjs"
      ),
    },
  },

  server: {
    port: 1000,
  },
}); 