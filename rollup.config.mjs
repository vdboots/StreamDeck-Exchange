import typescript from "@rollup/plugin-typescript";
import nodeResolve from "@rollup/plugin-node-resolve";
import commonjs from "@rollup/plugin-commonjs";

export default {
  input: "src/plugin.ts",
  output: {
    file: "com.vidabo.exchange.sdPlugin/bin/plugin.js",
    format: "esm",
    sourcemap: true,
    inlineDynamicImports: true,
  },
  plugins: [
    typescript({
      tsconfig: "./tsconfig.json",
      compilerOptions: { outDir: "./com.vidabo.exchange.sdPlugin/bin" },
    }),
    nodeResolve({ preferBuiltins: true }),
    commonjs(),
  ],
  external: (id) => {
    // Treat all Node.js builtins as external (both "fs" and "node:fs" forms)
    const builtins = ["http", "https", "url", "crypto", "child_process", "fs", "path", "os", "net", "events", "stream", "buffer", "util", "querystring", "zlib", "tls", "process", "assert", "constants", "fs/promises"];
    const bare = id.replace(/^node:/, "");
    return builtins.includes(bare);
  },
};
