import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";

/** Writes sw.js with the exact files of this build and a version made from their contents. */
function offlineCopy(): Plugin {
  return {
    name: "argus-offline-copy",
    apply: "build",
    generateBundle(_, bundle) {
      const files = ["/", "/manifest.webmanifest", "/icon.svg"];
      const h = createHash("sha256");
      // Sorted by name: assets (fonts) are emitted in a different order on each build, and the release check
      // needs the same sw.js from the same commit.
      for (const [name, item] of Object.entries(bundle).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
        if (name.endsWith(".map")) continue;
        files.push("/" + name);
        h.update(name).update(item.type === "chunk" ? item.code : item.source);
      }
      const template = readFileSync(new URL("./sw-template.js", import.meta.url), "utf8");
      const version = h.update(JSON.stringify(files)).update(template).digest("hex").slice(0, 16);
      const source = template
        .replace("__VERSION__", version)
        .replace("__FILES__", JSON.stringify(files));
      this.emitFile({ type: "asset", fileName: "sw.js", source });
    },
  };
}

export default defineConfig({
  plugins: [react(), offlineCopy()],
  server: { port: 5173 },
  build: { target: "es2022", sourcemap: true },
});
