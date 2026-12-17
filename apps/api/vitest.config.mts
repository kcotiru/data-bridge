import swc from "unplugin-swc";
import { defineConfig } from "vitest/config";

export default defineConfig({
  // SWC emits decorator metadata, which Nest DI needs and esbuild does not
  plugins: [swc.vite({ module: { type: "es6" } })],
  test: {
    globals: false,
    projects: [
      { extends: true, test: { name: "unit", include: ["src/**/*.spec.ts"] } },
      {
        extends: true,
        test: {
          name: "integration",
          include: ["test/**/*.spec.ts"],
          fileParallelism: false, // specs share one database
          globalSetup: ["test/setup/global-setup.ts"],
          setupFiles: ["test/setup/env.ts"],
        },
      },
    ],
  },
});
