import swc from "unplugin-swc";
import { defineConfig } from "vitest/config";

export default defineConfig({
  // SWC emits decorator metadata, which Nest DI needs and esbuild does not
  plugins: [swc.vite({ module: { type: "es6" } })],
  test: { globals: false, include: ["src/**/*.spec.ts", "test/**/*.spec.ts"] },
});
