import path from 'node:path';
import { pathToFileURL } from 'node:url';
const root = process.cwd();
const base = (await import(pathToFileURL(path.join(root, 'vite.config.ts')).href)).default;
const marks: [string, string][] = [
  ["const inbox = createInbox", "performance.mark('main.tsx runs');\nconst inbox = createInbox"],
  ["async function boot() {\n  await api.setClock(-new Date().getTimezoneOffset() * 60);\n  const state = await api.state();", "async function boot() {\n  performance.mark('boot');await api.setClock(-new Date().getTimezoneOffset() * 60);performance.mark('clock set');\n  const state = await api.state();performance.mark('state here');"],
  ["stopMoving();\n", "performance.mark('booted');stopMoving();\n"],
  ["// Right-click is Faber's own", "performance.mark('drafts asked');\n// Right-click is Faber's own"],
  ["document.getElementById('first')?.remove();", "performance.mark('rendered');document.getElementById('first')?.remove();"],
];
export default { ...base, build: { ...base.build, minify: true }, plugins: [{ name: 'marks', enforce: 'pre', transform(this: any, code: string, id: string) {
  if (!id.replaceAll('\\', '/').endsWith('/ui/main.tsx')) return;
  code = code.replaceAll('\r\n', '\n');
  for (const [a, b] of marks) { if (!code.includes(a)) this.warn('NOT FOUND ' + a.slice(0, 60)); code = code.replace(a, () => b); }
  return code;
} }, ...base.plugins] };
