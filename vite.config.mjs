import { defineConfig } from "vite";
import tailwind from "@tailwindcss/vite";
export default defineConfig({
  root: "dashboard",
  base: "/dashboard/",
  publicDir: false,
  plugins: [tailwind()],
  define: { __GAME_ORIGIN__: JSON.stringify(process.env.GAME_ORIGIN || "") },
  build: {
    rollupOptions: {
      onwarn(warn, handler) {
        if (warn.code !== "MODULE_LEVEL_DIRECTIVE") handler(warn);
      },
    },
    outDir: "../public/dashboard",
    emptyOutDir: true,
  },
  esbuild: { jsx: "automatic" },
});
