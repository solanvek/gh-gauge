import { defineConfig, lazyPlugins } from "vite-plus";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  base: "./",
  plugins: lazyPlugins(() => [tailwindcss()]),
  build: {
    outDir: "site",
  },
  pack: {
    entry: ["src/cli.ts"],
    fixedExtension: false,
    minify: true,
  },
  test: {
    restoreMocks: true,
    unstubEnvs: true,
  },
  staged: {
    "*": "vp check --fix",
  },
  fmt: {},
  lint: {
    rules: {
      "vite-plus/prefer-vite-plus-imports": "error",
      "vite-plus/vitest-matcher-types": "error",
    },
    jsPlugins: [{ name: "vite-plus", specifier: "vite-plus/oxlint-plugin" }],
    options: { typeAware: true, typeCheck: true },
  },
});
