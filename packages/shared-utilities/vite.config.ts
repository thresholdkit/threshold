import { defineConfig } from "vite-plus";

export default defineConfig({
  pack: {
    entry: ["src/types.ts", "src/output.ts", "src/time.ts"]
  },
  test: { name: "shared-utilities" }
});
