// What Faber still decides in code before a session starts: stack gates from marker files, the role a helper works in and the
// skills a person names. Which catalog skill fits a request is the model's choice, read from the index (R601).
import { lstat } from 'node:fs/promises';
import { join } from 'node:path';
import { asciiLower, isAlphanumeric, isSpace } from '../../../lib/text.ts';
import type { ToolItem } from '../../../shared/projects.ts';

const STACKS: Readonly<Record<string, string>> = {
  'swift-concurrency': 'swift',
  'swiftui-expert-skill': 'swift',
  'flutter-add-widget-test': 'flutter',
  'flutter-apply-architecture-best-practices': 'flutter',
  'expo-router': 'expo',
  'react-native-best-practices': 'react-native',
  'jetpack-compose-performance': 'compose',
  'prisma-client-api': 'prisma',
  'firebase-firestore': 'firestore',
  'supabase-postgres-best-practices': 'postgres',
  'stripe-best-practices': 'stripe',
  'workers-best-practices': 'cloudflare',
  auth0: 'auth0',
  'ue-cpp-foundations': 'unreal',
  'unreal-blueprints': 'unreal',
  'bevy-ecs': 'bevy',
  'love2d-game-development': 'love2d',
  'phaser-core': 'phaser',
  'phaser-arcade-physics': 'phaser',
  'pixijs-rendering': 'pixijs',
  'threejs-materials-lighting': 'threejs',
};
const FAMILIES = ['android', 'godot', 'unity', 'roblox', 'minecraft'];
/** Stack tags are authored here beside the pinned catalog, never read from downloaded skill text. */
export const itemStack = (id: string): string | undefined =>
  Object.hasOwn(STACKS, id) ? STACKS[id] : FAMILIES.find((family) => id.startsWith(`${family}-`));

export const GENERIC_CAPABILITY = 'Catalog instructions for this capability';
const CAPABILITIES: Readonly<Record<string, string>> = {
  'systematic-debugging': 'Diagnose a software failure before changing code',
  'test-driven-development': 'Implement a software change through regression tests',
  ponytail: 'Keep implementation small and reuse existing code',
  'design-taste-frontend': 'Design frontend layout and visual direction',
  'improve-codebase-architecture': 'Improve software module boundaries',
  'grill-me': 'Clarify a proposal through focused questions',
  'mcp-builder': 'Build an MCP tool server',
  'skill-creator': 'Create or improve an agent instruction skill',
  'emil-design-eng': 'Polish interface interactions and visual details',
  'animation-performance': 'Diagnose and improve interface animation performance',
  stageshow: 'Create illustrated product demos and rehearse their motion',
  'supabase-postgres-best-practices': 'Optimize Postgres database queries and schema',
  'stripe-best-practices': 'Implement Stripe billing and payment integrations',
  'workers-best-practices': 'Implement Cloudflare Workers services',
  'prisma-client-api': 'Use Prisma database client APIs',
  'firebase-firestore': 'Implement Firebase Firestore storage',
  'react-native-best-practices': 'Improve React Native applications',
  auth0: 'Implement Auth0 authentication',
  'expo-router': 'Implement Expo Router navigation',
  'swift-concurrency': 'Diagnose and implement Swift concurrency',
  'flutter-add-widget-test': 'Add Flutter widget tests',
  'jetpack-compose-performance': 'Improve Jetpack Compose rendering performance',
  'chrome-devtools': 'Measure and diagnose browser rendering and performance',
  'playwright-mcp': 'Automate browser testing in an isolated headless Chrome',
  context7: 'Look up current library documentation without an account',
  'roblox-dev-skill': 'Develop Roblox games with Luau and the built-in Studio tools',
  'sequential-thinking': 'Work through complex problems step by step in memory',
};
export const itemCapability = (id: string): string => (Object.hasOwn(CAPABILITIES, id) ? CAPABILITIES[id]! : GENERIC_CAPABILITY);

/** Fixed marker files whose presence names a stack. No recursion, file content or configuration is read here; the stacks of
 * dependencies come from the manifests, with the rest of the project's facts. */
const MARKERS: readonly (readonly [string, string])[] = [
  ['Package.swift', 'swift'],
  ['pubspec.yaml', 'flutter'],
  ['schema.prisma', 'prisma'],
  ['prisma/schema.prisma', 'prisma'],
  ['wrangler.toml', 'cloudflare'],
  ['wrangler.jsonc', 'cloudflare'],
  ['wrangler.json', 'cloudflare'],
  ['firebase.json', 'firestore'],
  ['firestore.rules', 'firestore'],
  ['supabase/config.toml', 'postgres'],
  ['app/src/main/AndroidManifest.xml', 'android'],
  ['project.godot', 'godot'],
  ['ProjectSettings/ProjectVersion.txt', 'unity'],
  ['default.project.json', 'roblox'],
  ['src/main/resources/fabric.mod.json', 'minecraft'],
  ['src/main/resources/META-INF/neoforge.mods.toml', 'minecraft'],
];
/** The stacks of a project: its manifests' dependencies and its marker files, never words in a request. */
export async function projectStacks(folder: string | undefined, manifests: readonly string[]): Promise<Set<string>> {
  const stacks = new Set(manifests);
  if (folder === undefined) return stacks;
  const found = await Promise.all(MARKERS.map(([file]) => lstat(join(folder, file)).then((own) => own.isFile(), () => false)));
  MARKERS.forEach(([, stack], i) => found[i] && stacks.add(stack));
  return stacks;
}

const lastChar = (text: string): string | undefined => Array.from(text.slice(-2)).at(-1);
const firstChar = (text: string): string | undefined => Array.from(text.slice(0, 2))[0];
const joins = (c: string): boolean => isAlphanumeric(c) || c === '-' || c === '_';

/** Whether the name stands at this place as a request for it, rather than inside another word, a path or a file name. */
function standsAt(text: string, name: string, at: number, bare: boolean): boolean {
  const before = text.slice(0, at);
  const after = text.slice(at + name.length);
  const next = firstChar(after);
  if (next !== undefined && joins(next)) return false;
  const lead = lastChar(before);
  if (lead === '@') {
    const earlier = lastChar(before.slice(0, -1));
    return earlier === undefined || isSpace(earlier);
  }
  if (lead === ':') {
    if (!before.endsWith('faber:')) return false;
    const earlier = lastChar(before.slice(0, -'faber:'.length));
    return earlier === undefined || !(joins(earlier) || earlier === ':');
  }
  // A bare id inside a path or a file name is that path, not a request.
  return bare && !(lead !== undefined && (joins(lead) || '/\\.@'.includes(lead))) && !/^[/\\]/.test(after);
}
function names(text: string, name: string, bare: boolean): boolean {
  if (name === '') return false;
  const loose = bare && /[-0-9]/.test(name);
  for (let at = text.indexOf(name); at >= 0; at = text.indexOf(name, at + name.length)) if (standsAt(text, name, at, loose)) return true;
  return false;
}
/**
 * A skill the person names, by a mark rather than a guess from words: `@name` or `faber:name`, where the name is the item's id,
 * the short name its skill is listed under, or the plugin it is a part of. A skill's own id with a hyphen or a digit
 * (`systematic-debugging`) also counts bare; a short name never does, since `release-notes` and `tower-defense` are ordinary
 * words. A tool server always needs the mark: a process is never started from a name in pasted text. `/name` is no mark (a
 * message that starts with a slash goes to the CLI as its own command, and a route looks the same), and neither are backticks,
 * which hold code.
 */
export function named(request: string, item: Pick<ToolItem, 'id' | 'cliName' | 'server'>): boolean {
  if (request === '') return false;
  const text = asciiLower(request);
  const id = asciiLower(item.id);
  const at = id.indexOf('--');
  const marked = [id, item.cliName === undefined ? undefined : asciiLower(item.cliName), at < 0 ? undefined : id.slice(0, at)];
  return marked.some((name) => name !== undefined && names(text, name, false)) || (item.server === undefined && names(text, id, true));
}

const CHANGES = new Set(['test-driven-development', 'mcp-builder', 'skill-creator', 'stageshow', 'copywriting', 'design-taste-frontend']);
const READS = new Set(['android-intent-security', 'android-permissions-security', 'game-performance-optimization']);
const READING_JOBS = new Set(['debugging', 'architecture', 'planning', 'plan', 'data', 'database', 'writing', 'notes', 'documents', 'docs', 'research', 'performance', 'security', 'review', 'analysis', 'quality', 'code-review']);
const JUDGING_JOBS = new Set(['design', 'design-review', 'lean', 'testing']);
export const readsOnly = (job: string | undefined): boolean => job === 'read' || job === 'review' || job === 'advise';
/** Read-only roles get analysis aids. */
export function jobAllowsSkill(job: string, item: Pick<ToolItem, 'id' | 'job'>): boolean {
  if (!readsOnly(job)) return true;
  if (CHANGES.has(item.id)) return false;
  return READS.has(item.id) || READING_JOBS.has(item.job) || (JUDGING_JOBS.has(item.job) && job !== 'read');
}
