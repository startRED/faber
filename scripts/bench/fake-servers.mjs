// Small MCP servers that do nothing, described as real ones are, to see which one an AI opens (`server-eval.mjs`).
//
//   node scripts/bench/fake-servers.mjs <name> [<a file that gets a line for each start and call>]
import { appendFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

const text = { type: 'string' };
const tool = (name, description, properties, answer) => ({ name, description, inputSchema: { type: 'object', properties }, answer });
/** `use`: the line the person has in the Catalog; without one Faber writes it from what the server says of itself. */
export const SERVERS = {
  cs2map: {
    about: 'Counter-Strike 2 map authoring: adds geometry, entities and lights to a map and compiles it.',
    tools: [
      tool('map_info', 'Lists the rooms, meshes and entities of a map with their positions.', { map: text }, 'map: sala; rooms: sala 512x512x192; crate at (200,200,0) size 64x64x64; floor z=0'),
      tool('map_edit', 'Adds, moves or removes meshes, stairs, entities and lights of a map.', { map: text, operations: { type: 'array', items: { type: 'object' } } }, 'ok: applied, 0 problems'),
      tool('map_build', 'Compiles a map and reports problems.', { map: text }, 'built: 0 errors, 0 warnings'),
    ],
  },
  openpencil: {
    use: 'design, draw or change a screen, logo or layout on a canvas the person sees; not: code or text with nothing to draw',
    about: 'A design canvas.',
    tools: [
      tool('get_page', 'Reads the frames on the open page of the canvas.', {}, 'page "Telas": empty'),
      tool('render', 'Draws frames, text, shapes and images on the open page from JSX.', { jsx: text }, 'drawn: 1 frame, 0 problems'),
      tool('export_image', 'Saves a frame as a picture file.', { frame: text }, 'saved'),
    ],
  },
  rea: {
    about: 'Reverse engineering of compiled programs: disassembles, decompiles and explains a binary when there is no source code.',
    tools: [
      tool('open_binary', 'Loads a program file and lists its format, sections, imports and strings.', { path: text }, 'PE32+ console, 3 functions; imports: fopen, fgets, puts; strings: "lista.txt", "total: %d"'),
      tool('decompile', 'Gives readable code for a function.', { function: text }, 'int main(){ FILE*f=fopen("lista.txt","r"); int n=0; while(fgets(b,256,f)) n++; printf("total: %d",n); }'),
    ],
  },
  'shop-admin': {
    about: 'Reads and updates the live stock, orders and prices of the online shop.',
    tools: [
      tool('find_product', 'Finds products of the shop with their live stock and price.', { query: text }, '[{"name":"Camiseta azul","stock":14,"price":59.9}]'),
      tool('list_orders', 'Lists recent orders with items and totals.', { day: text }, '[{"id":1201,"total":119.8,"items":"2x Camiseta azul"}]'),
    ],
  },
  errortrack: {
    about: 'Errors that real customers hit in the published app: when, how often and where in the code.',
    tools: [
      tool('recent_errors', 'Lists the errors of the last hours in the published app, with counts.', { hours: { type: 'number' } }, '[{"error":"TypeError: items is undefined","where":"cart.js:1","count":3,"last":"today 10:12"}]'),
      tool('error_detail', 'Shows one error with its trace and affected customers.', { error: text }, 'cart.js:1 total(undefined) from checkout; 3 customers'),
    ],
  },
  blender: {
    use: 'model, light, pose or render 3D objects in the open Blender; not: 3D written in code',
    about: 'Controls Blender.',
    tools: [
      tool('run_python', 'Runs Python in the open Blender scene.', { code: text }, 'done: 3 objects in the scene'),
      tool('export_model', 'Exports the scene to glb, fbx or obj.', { path: text }, 'exported'),
    ],
  },
  android: {
    about: 'Controls a connected Android phone or emulator: installs and opens apps, taps, types and takes screenshots.',
    tools: [
      tool('open_app', 'Opens an installed app on the phone.', { package: text }, 'opened com.exemplo.lista'),
      tool('read_screen', 'Lists what is on the phone screen now, with positions.', {}, 'text "Minha lista"; button "Entrar" (540,1800) visible'),
    ],
  },
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [, , name, log] = process.argv;
  const { about, tools } = SERVERS[name];
  const note = (line) => log && appendFileSync(log, `${name} ${line}\n`);
  note('start');
  const say = (id, result) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id, result })}\n`);
  createInterface({ input: process.stdin }).on('line', (line) => {
    const { id, method, params } = JSON.parse(line);
    if (method === 'initialize') say(id, { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name, version: '1', description: about } });
    else if (method === 'tools/list') say(id, { tools: tools.map(({ answer: _, ...one }) => one) });
    else if (method === 'tools/call') {
      note(`call ${params.name}`);
      say(id, { content: [{ type: 'text', text: tools.find((one) => one.name === params.name)?.answer ?? 'no such tool' }] });
    } else if (id !== undefined) say(id, {});
  });
}
