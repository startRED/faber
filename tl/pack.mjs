import { pathToFileURL } from 'node:url';
const { dist } = await import(new URL("../scripts/dist.mjs", import.meta.url).href);
console.log((await dist({ version: '2.1.0', installer: false, out: process.argv[2] })).app);
