// When each catalog skill is worth opening, in Faber's own words, and the kinds of project it is for. The line is what the
// model chooses by (R601), so it names the moment and the thing, never a virtue. Written beside the pins and never read from
// downloaded text; `tests/node/projects/tool_catalog.test.ts` keeps one for every skill on offer.
import type { ToolItem } from '../../../shared/projects.ts';

export interface Use {
  /** The moment it helps, in one line. */
  readonly use: string;
  readonly not?: string;
  /** The kinds of project it is for: any of them is enough, none means every project. */
  readonly stacks?: readonly string[];
}
/** Anything that can be a game, for the skills about playing rather than about an engine. */
const GAME = ['godot', 'unity', 'roblox', 'minecraft', 'unreal', 'phaser', 'pixijs', 'threejs'] as const;
/** Where 3D models end up. */
const MODELS = ['blender', 'source2', ...GAME] as const;

export const USES: Readonly<Record<string, Use>> = {
  'systematic-debugging': { use: 'a bug, crash, failing test or anything that behaves wrong, before changing code to fix it', not: 'questions about debugging tools' },
  'test-driven-development': { use: 'new logic or a bug fix in a project that has tests: write the failing test first', not: 'visual tweaks, texts or throwaway scripts' },
  ponytail: { use: 'writing or changing code: find the smallest change that reuses what is there', not: 'questions about architecture without editing code' },
  'ponytail-review': { use: 'review a finished code change for needless complexity, missed callers and missing tests', not: 'writing the change or proofreading text' },
  'change-impact': { use: 'before a broad change, map affected callers, saved data and tests', not: 'one isolated edit or a final code review' },
  'performance-optimization': { use: 'measure a slow page, action or query and repeat the same workload after the fix', not: 'animation stutter or visual polish' },
  'database-migrations': { use: 'change a table while preserving records and keeping older app versions working', not: 'tuning a query or applying changes to production' },
  'validate-data': { use: 'before sharing numbers, check joins, denominators and incomplete periods', not: 'formatting a spreadsheet or exploring a new table' },
  'explore-data': { use: 'open an unfamiliar table and identify what each row means, gaps, duplicates and patterns', not: 'checking a finished conclusion' },
  'market-research': { use: 'compare competing products or estimate market size from dated sources', not: 'writing a pitch from agreed facts' },
  'reverse-engineer-anything': { use: 'explain how a program works when its source is unavailable and the person may analyze it', not: 'reading available source code' },
  'design-taste-frontend': { use: 'building or restyling a page, landing page or site: choose layout, type and colour before the code', not: 'backend-only changes' },
  'mcp-builder': { use: 'building an MCP server that gives an AI new tools' },
  'skill-creator': { use: 'writing or improving a skill (SKILL.md) for an AI' },
  'emil-design-eng': { use: 'a screen works and must feel finished: hover, press, focus, spacing and new motion or transitions', not: 'motion tied to scrolling in a project that has GSAP' },
  'improve-animations': { use: 'fix motion that is there: it stutters, restarts or ignores a second click', not: 'designing a new transition or a slow query' },
  impeccable: { use: 'critique, polish or harden a screen that exists: unclear hierarchy, crowded layout, fragile states', not: 'choosing a new visual direction' },
  accessibility: { use: 'check a working page with the keyboard for focus order, control names and contrast', not: 'choosing a visual style' },
  'break-ui': { use: 'a screen is ready: try it with long, empty and strange data before delivering' },
  stageshow: { use: 'an illustrated demo that acts out how a product works', not: 'ordinary UI edits without an illustrated demo' },
  'gsap-core': { use: 'animating with GSAP: tweens, easing, stagger and defaults' },
  humanizer: { use: 'a text for people reads like an AI wrote it', not: 'code, technical logs, or questions about the tool' },
  copywriting: { use: 'the words of a landing page, a store page or an announcement' },
  'marketing-seo-audit': { use: 'a public site does not show up in search, or is about to launch' },
  'json-canvas': { use: 'creating or editing an Obsidian .canvas file', stacks: ['obsidian'] },
  'obsidian-bases': { use: 'creating or editing an Obsidian .base file', stacks: ['obsidian'] },
  'obsidian-markdown': { use: 'notes of an Obsidian vault: wikilinks, embeds, callouts and properties', not: 'plain markdown edits outside Obsidian or questions about the skill', stacks: ['obsidian'] },
  'supabase-postgres-best-practices': { use: 'Postgres or Supabase tables, queries, indexes and row security', stacks: ['postgres'] },
  'stripe-best-practices': { use: 'charging with Stripe: checkout, subscriptions and webhooks', stacks: ['stripe'] },
  'workers-best-practices': { use: 'code that runs on Cloudflare Workers', stacks: ['cloudflare'] },
  'prisma-client-api': { use: 'reading and writing data with Prisma Client', stacks: ['prisma'] },
  'firebase-firestore': { use: 'storing data in Firestore: rules, queries and indexes', stacks: ['firestore'] },
  auth0: { use: 'sign-in with Auth0', stacks: ['auth0'] },
  'react-native-best-practices': { use: 'a React Native app is slow, heavy or drops frames', stacks: ['react-native'] },
  'expo-router': { use: 'screens and navigation of an Expo app', stacks: ['expo'] },
  'swift-concurrency': { use: 'async code, actors and data races in Swift', stacks: ['swift'] },
  'swiftui-expert-skill': { use: 'building or reviewing SwiftUI screens', stacks: ['swift'] },
  'flutter-add-widget-test': { use: 'testing a Flutter widget', stacks: ['flutter'] },
  'flutter-apply-architecture-best-practices': { use: 'organizing the layers of a Flutter app', stacks: ['flutter'] },
  'jetpack-compose-performance': { use: 'a Jetpack Compose screen is slow', stacks: ['compose', 'android'] },
  'ue-cpp-foundations': { use: 'Unreal C++: UObject, reflection, memory and modules', stacks: ['unreal'] },
  'unreal-blueprints': { use: 'Unreal Blueprints, and what to leave to C++', stacks: ['unreal'] },
  'phaser-core': { use: 'scenes, loading and the game loop in Phaser', stacks: ['phaser'] },
  'phaser-arcade-physics': { use: 'movement and collisions in Phaser', stacks: ['phaser'] },
  'pixijs-rendering': { use: 'drawing 2D with PixiJS', stacks: ['pixijs'] },
  'threejs-materials-lighting': { use: 'materials, lights and shadows in Three.js', stacks: ['threejs'] },
  'godot-nodes-scenes': { use: 'building or fixing scenes and node trees, or a scene that will not load' },
  'unity-physics': { use: 'collisions, triggers, rigidbodies or anything that jitters or falls through' },
  'unreal-cpp-gameplay': { use: 'actors, components and game rules in C++, and the compile and test loop', stacks: ['unreal'] },
  'roblox-security': { use: 'a remote, a purchase, currency or anything a cheater could call from the client' },
  'roblox-monetization': { use: 'game passes, developer products, subscriptions and purchase receipts' },
  'roblox-simulator-economy': { use: 'the numbers of a simulator, tycoon or idle game: upgrade costs, income, rebirths' },
  'threejs-gameplay-systems': { use: 'starting or growing a 3D browser game: loop, controls, camera, collisions, objectives', stacks: ['threejs'] },
  'web-game-playtest': { use: 'a browser game must be proven by playing it: start, input, score, restart', stacks: ['threejs', 'phaser', 'pixijs'] },
  'create-game-assets': { use: 'sprites, tiles, icons or textures that must share one style', stacks: GAME },
  'blender-core': { use: 'any work in Blender: running it, reading a .blend, or an API error; open before the other blender skills', stacks: MODELS },
  'blender-hardsurface-modeling': { use: 'modeling a weapon, vehicle, furniture or other hard object', stacks: MODELS },
  'blender-environment-kits': { use: 'modular walls, floors, doors and props to assemble a map', stacks: MODELS },
  'blender-pbr-materials': { use: 'materials and textures of a model', stacks: MODELS },
  'blender-retopology-uv': { use: 'a heavy, scanned or AI-made mesh needs clean topology or UVs', stacks: MODELS },
  'blender-game-optimization': { use: 'models too heavy for a game: polygon budget, LODs, collision', stacks: MODELS },
  'blender-export-pipelines': { use: 'exporting to FBX or glTF, or a model that arrives with wrong scale, axis or textures', stacks: MODELS },
  'minecraft-plugin-dev': { use: 'a Paper or Bukkit server plugin: commands, events, saved data' },
  'minecraft-datapack': { use: 'recipes, loot, functions and rules with a datapack' },
  'minecraft-resource-pack': { use: 'textures, models, sounds and fonts with a resource pack' },
  supabase: { use: 'anything with Supabase: tables, sign-in, storage, functions and who may read what', not: 'a Postgres database hosted elsewhere', stacks: ['postgres'] },
  'react-best-practices': { use: 'React or Next.js code: components, data loading, or a page or list slow to open', stacks: ['react'] },
  'expo-native-ui': { use: 'building or styling the screens of an Expo app', stacks: ['expo'] },
  'expo-upgrade': { use: 'moving an app to a newer Expo SDK, or errors after doing it', stacks: ['expo'] },
  'eas-app-stores': { use: 'building an Expo app for release or sending it to the App Store or Google Play', stacks: ['expo'] },
  'gsap-scrolltrigger': { use: 'anything that appears, moves or stays put as the page scrolls, in a project that has GSAP' },
  docx: { use: 'creating, reading or changing a Word file (.docx)' },
  pptx: { use: 'creating, reading or changing slides (.pptx)' },
  xlsx: { use: 'the result or the source is a spreadsheet (.xlsx, .csv)' },
  pdf: { use: 'reading, creating, joining, splitting or filling in a PDF' },
  'marketing-product-marketing': { use: 'before the first marketing text: who the product is for and why they would choose it' },
  'marketing-launch': { use: 'planning a launch or announcement: what to prepare, where and when' },
  'marketing-ai-seo': { use: 'the site should be quoted in answers of AI assistants' },
  'frontend-design': { use: 'a new screen or page needs a look of its own, not the usual template', not: 'a small fix to a screen that already has its look' },
  'game-feel': { use: 'a mechanic works but feels flat: shake, hit-stop, squash and knockback' },
  'game-level-design': { use: 'laying out a level or map, or players get lost or stuck' },
  'game-ui-ux': { use: 'the HUD, menus and controller navigation of a game' },
  'game-camera-systems': { use: 'a game camera: follow, look-ahead, orbit, jitter or clipping' },
  'game-save-systems': { use: 'saving and loading progress, or saves that break after an update' },
  'game-performance-optimization': { use: 'a game stutters or runs at a low frame rate' },
  'game-platformer-design': { use: 'the jump, dash and levels of a 2D platformer' },
  'game-tower-defense-design': { use: 'paths, waves, targeting and economy of a tower defense' },
  'game-procedural-generation': { use: 'maps, dungeons, terrain or loot made by code from a seed' },
  'godot-gdscript': { use: 'writing or fixing GDScript in Godot 4, or porting 3.x code' },
  'godot-2d-movement': { use: 'moving a 2D character in Godot: platformer, top-down, slopes' },
  'godot-3d-essentials': { use: 'camera, lights, sky and materials of a Godot 3D scene, or one that renders black' },
  'godot-animation': { use: 'AnimationPlayer, AnimationTree and tweens in Godot' },
  'godot-audio': { use: 'sound, music and volume in Godot' },
  'godot-gdscript-headless-testing': { use: 'testing a Godot project without opening it, or in CI' },
  'godot-multiplayer': { use: 'online or LAN play in Godot' },
  'godot-physics': { use: 'bodies, areas, layers and raycasts in Godot, or things passing through each other' },
  'godot-shaders': { use: 'writing or fixing a .gdshader' },
  'godot-tilemap': { use: '2D tile levels in Godot' },
  'godot-ui-control': { use: 'menus and HUD with Godot Control nodes' },
  'unity-csharp-scripting': { use: 'writing or fixing C# gameplay scripts in Unity' },
  'unity-animation': { use: 'the Animator, blend trees and root motion in Unity' },
  'unity-build-pipeline': { use: 'building or shipping a Unity game, or an error only in the build' },
  'unity-input-system': { use: 'keyboard, controller and touch input in Unity' },
  'unity-scriptableobjects': { use: 'items, cards and settings as Unity data assets' },
  'roblox-luau': { use: 'writing or fixing Luau scripts, services and modules' },
  'roblox-world-building': { use: 'maps, terrain, lighting and effects made by code in Roblox' },
  'roblox-characters': { use: 'player characters, respawn, rigs and tools in Roblox' },
  'roblox-datastores': { use: 'saving player data in Roblox, or data that is lost or duplicated' },
  'roblox-networking': { use: 'RemoteEvents and what the server decides in Roblox' },
  'roblox-physics': { use: 'constraints, collision groups, raycasts and moving parts in Roblox' },
  'roblox-ui': { use: 'HUD, shop and menus in Roblox, on phone and controller too' },
  'minecraft-modding': { use: 'a Fabric, NeoForge or Forge mod' },
  'minecraft-server-admin': { use: 'setting up, tuning or fixing a Minecraft server' },
  'chrome-devtools': { use: 'measure a web page in a real browser: why it loads slowly, memory, network, accessibility', not: 'reading the code of a page or changing its look' },
  'playwright-mcp': { use: 'prove that a site works: open it, click, type and look at what happens', not: 'a page that needs no clicking, or one already tested' },
  context7: { use: 'the current documentation of a library before writing code with it, when its version may have changed', not: 'what the project itself or settled knowledge answers' },
};
/** Families whose names say their stack. */
const FAMILIES = ['android', 'godot', 'unity', 'roblox', 'minecraft'];
export const useOf = (id: string): Use | undefined => (Object.hasOwn(USES, id) ? USES[id] : undefined);
export function itemStacks(id: string): readonly string[] {
  const own = useOf(id)?.stacks;
  if (own) return own;
  if (id.startsWith('game-')) return GAME;
  return FAMILIES.filter((family) => id.startsWith(`${family}-`));
}
/** Whether an item is for any project, or for one of these kinds. */
export const onStacks = (item: Pick<ToolItem, 'id'>, stacks: ReadonlySet<string>): boolean => {
  const own = itemStacks(item.id);
  return own.length === 0 || own.some((stack) => stacks.has(stack));
};
