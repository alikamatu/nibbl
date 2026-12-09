import path from "node:path";

const quote = (file) => JSON.stringify(file);

/** @type {import("lint-staged").Configuration} */
const config = {
  "web/**/*.{ts,tsx,js,jsx}": (files) => {
    const relFiles = files
      .map((f) => quote(path.relative(path.join(process.cwd(), "web"), f)))
      .join(" ");
    const absFiles = files.map(quote).join(" ");
    return [
      `pnpm --filter @nibbl/web exec eslint --fix ${relFiles}`,
      `pnpm exec prettier --write ${absFiles}`,
    ];
  },
  "{packages,web,.github}/**/*.{css,json,md,yml,yaml,cjs,mjs}": (files) =>
    `pnpm exec prettier --write ${files.map(quote).join(" ")}`,
  "*.{json,md,yml,yaml,cjs,mjs}": (files) =>
    `pnpm exec prettier --write ${files.map(quote).join(" ")}`,
  "backend/**/*.go": (files) => [
    `gofmt -s -w ${files.map(quote).join(" ")}`,
    "go -C backend vet ./...",
  ],
};

export default config;
