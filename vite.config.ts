import { defineConfig } from "vite";
import { resolve } from "path";

export default defineConfig({
  build: {
    minify: 'terser',
    sourcemap: true,
    lib: {
      entry: {
        index: resolve(__dirname, "src/index.ts"),
        browser: resolve(__dirname, "src/browser.ts"),
        node: resolve(__dirname, "src/node.ts"),
        nfsp: resolve(__dirname, "src/nfsp.ts"),
        content: resolve(__dirname, "src/content.ts"),
        transfer: resolve(__dirname, "src/transfer.ts"),
        aiws_ext: resolve(__dirname, "src/aiws_ext.ts"),
        aiws_scene: resolve(__dirname, "src/aiws_scene.ts"),
        "app-frame": resolve(__dirname, "src/app-frame.ts"),
        invoke: resolve(__dirname, "src/invoke.ts"),
        "open-app": resolve(__dirname, "src/open_app.ts"),
        provision: resolve(__dirname, "src/provision.ts"),
        xllm: resolve(__dirname, "src/xllm/index.ts"),
        xllm_dev: resolve(__dirname, "src/xllm/dev.ts"),
        xllm_deno: resolve(__dirname, "src/xllm/hosts/deno/index.ts"),
      },
      name: "buckyos",
      fileName: (format, entryName) => `${entryName}.${format === 'es' ? 'mjs' : 'cjs'}`,
      formats: ["es", "cjs"],
    },
    rollupOptions: {
      // provision is node-only: never bundle node builtins (and keep them out
      // of the browser entries, which must not import them at all)
      external: [/^node:/],
    },
  },
});
