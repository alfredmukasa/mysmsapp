/// <reference types="@cloudflare/vitest-plugin/types" />

/** Vite reads files at build time with this. */
interface ImportMeta { glob<T>(pattern: string, options: { query: '?raw'; import: 'default'; eager: true }): Record<string, T> }
