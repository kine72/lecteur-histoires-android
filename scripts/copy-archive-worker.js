import { cpSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";

const source = resolve("node_modules/libarchive.js/dist");
const destination = resolve("public/libarchive");

mkdirSync(destination, { recursive: true });
// Le worker 1.3.0 charge aussi ses fichiers WebAssembly depuis dist/wasm-gen.
// Copier uniquement worker-bundle.js laisse le worker démarrer sans son moteur WASM.
cpSync(source, destination, { recursive: true });
console.log("Libarchive worker and WASM assets copied to public/libarchive/");
