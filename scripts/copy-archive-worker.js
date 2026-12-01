import { copyFileSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
const source = resolve("node_modules/libarchive.js/dist/worker-bundle.js");
const destinationDir = resolve("public");
mkdirSync(destinationDir, { recursive: true });
copyFileSync(source, resolve(destinationDir, "worker-bundle.js"));
console.log("Libarchive worker copied to public/worker-bundle.js");
