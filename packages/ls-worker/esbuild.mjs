//@ts-check
import * as esbuild from "esbuild";
const minify = process.argv.includes("--minify");

const ctx = await esbuild.context({
    // Entry points for the vscode extension and the language server
    entryPoints: ["src/main.ts"],
    outdir: "out",
    bundle: true,
    target: "ES2022",
    format: "esm",
    loader: { ".ts": "ts" },
    external: ["vscode"],
    platform: "browser",
    sourcemap: true,
    minify
});

await ctx.rebuild();
ctx.dispose();
