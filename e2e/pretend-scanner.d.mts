import type { Server } from 'node:http';
export const BAD_WORDS: string;
export function pretendScanner(options: { port: number; token: string; slow?: number }): Promise<Server>;
