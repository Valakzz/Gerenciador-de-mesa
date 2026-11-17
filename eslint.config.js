import js from "@eslint/js";
import globals from "globals";

export default [
    { ignores: ["node_modules/**", "coverage/**"] },
    js.configs.recommended,
    {
        rules: {
            "no-unused-vars": ["error", { argsIgnorePattern: "^_", caughtErrors: "none" }],
            eqeqeq: ["error", "smart"],
            "prefer-const": "error",
            "no-var": "error"
        }
    },
    {
        files: ["index.js", "src/**/*.js", "scripts/**/*.js", "test/**/*.js", "eslint.config.js"],
        languageOptions: { ecmaVersion: 2024, sourceType: "module", globals: globals.node }
    },
    {
        // Scripts clássicos do navegador: compartilham o escopo global da página.
        files: ["public/js/**/*.js"],
        languageOptions: { ecmaVersion: 2024, sourceType: "script", globals: globals.browser },
        rules: {
            // Funções chamadas por outros scripts da mesma página parecem "não usadas" isoladamente.
            "no-unused-vars": ["error", { vars: "local", argsIgnorePattern: "^_", caughtErrors: "none" }]
        }
    }
];
