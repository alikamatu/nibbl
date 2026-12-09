/** @type {import("eslint").Linter.Config} */
module.exports = {
  extends: ["eslint:recommended", "prettier"],
  env: {
    es2022: true,
    node: true,
  },
  ignorePatterns: ["node_modules/", "dist/", ".next/", "out/", ".turbo/"],
};
