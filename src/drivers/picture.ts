// The `make_picture` tool: an AI with no picture tool of its own gets one drawn by Codex, on the person's ChatGPT plan. The
// engine draws and saves it (src/engine/make_picture.ts).
import { asText, field } from '../lib/json.ts';
import { charCount } from '../lib/text.ts';

export const NAME = 'make_picture';
/** The name the step has on screen. */
export const TOOL = 'MakePicture';
const MAX_PROMPT = 4000;
const DESCRIPTION =
  'Makes one new picture (illustration, photo, icon, mockup, texture) with the person\'s ChatGPT plan and saves it as a PNG in the working folder. Takes up to three minutes. ' +
  'Use it whenever the work needs a picture that does not exist; draw diagrams and charts yourself. Look at the result before you use it.';

export const mcpTool = () => ({
  name: NAME,
  description: DESCRIPTION,
  inputSchema: {
    type: 'object',
    properties: {
      prompt: { type: 'string', description: 'What the picture shows: subject, style, colours, format, and any text in it word for word.' },
      path: { type: 'string', description: 'A new file inside the working folder, ending in .png. Its folder must exist.' },
    },
    required: ['prompt', 'path'],
    additionalProperties: false,
  },
  _meta: { 'anthropic/alwaysLoad': true },
});

export interface Request {
  readonly prompt: string;
  readonly path: string;
}
/** Reads one call, or says in a sentence what is wrong with it. */
export const request = (input: unknown): Request | string => {
  const [prompt, path] = [(asText(field(input, 'prompt')) ?? '').trim(), (asText(field(input, 'path')) ?? '').trim()];
  if (prompt === '' || charCount(prompt) > MAX_PROMPT) return `prompt needs 1 to ${MAX_PROMPT} characters.`;
  return /[^/\\]\.png$/i.test(path) ? { prompt, path } : 'path must name a new .png file inside the working folder.';
};
