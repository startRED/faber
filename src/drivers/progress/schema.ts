// The plan and status tools as both CLIs are offered them: what the agent reads. The words are the product's own.

/** Steps one plan holds at most. */
export const MAX_STEPS = 12;
export const MAX_PARTS = 60;
export const MAX_FILES = 20;

export const PLAN_DESCRIPTION =
  "You can show a persistent checklist of up to 12 short imperative steps; update it when it changes. Keep exactly one in_progress while working. Every done step or advance needs evidence of what you ran or saw. Do not paste the list in text. Link a started conversation to its step. For big work give an estimate; for visible or behavior changes give a contract in the person's language, except questions and small fixes. For work the person can use, list parts in their words grouped by area and keep them current: add parts as the work grows, mark the one you are on now, send only changes by id, and send fresh with the new parts when the work enters a new phase.";

export const STATUS_DESCRIPTION =
  "Shows the person, in 3 to 6 words (at most 50 characters) and their language, what you are doing now, with no tool, command or file names: \"Fixing the login page\". You can use it when substantial work starts or the phase changes.";

export const planSchema = (): Record<string, unknown> => ({
  type: "object",
  properties: {
      steps: {
          type: "array",
          maxItems: MAX_STEPS,
          description: "The whole plan, in order.",
          items: {
              type: "object",
              properties: {
                  text: { type: "string", description: "A short imperative step." },
                  state: { type: "string", enum: ["pending", "in_progress", "done"] },
                  evidence: { type: "string", description: "Required when marking done: what you ran or looked at." },
                  check: { type: "string", description: "Optional executable check command (or verify/look) that must pass after edits before done is accepted." },
                  id: { type: "string", description: "Short id for waits; default s1, s2 by position." },
                  files: { type: "array", maxItems: MAX_FILES, items: { type: "string" }, description: "Paths or folders it will change, relative to the project." },
                  waits: { type: "array", items: { type: "string" }, description: "Ids of steps to finish first." },
                  read: { type: "boolean", description: "True when the step only reads (search, collect, review): a helper does it, with no copy." },
                  conversation: { type: "string", description: "Id of the conversation you started for this step." }
              },
              required: ["text", "state"],
              additionalProperties: false
          }
      },
      parts: {
          type: "array", maxItems: MAX_PARTS,
          description: "Changed parts by id. A new part needs area, name and state. At most 8 areas.",
          items: {
              type: "object",
              properties: {
                  id: { type: "string", description: "Short, stable id." },
                  area: { type: "string", description: "Up to 30 characters." },
                  name: { type: "string", description: "Up to 60 characters." },
                  state: { type: "string", enum: ["missing", "now", "done", "redo"] },
                  example: { type: "string", description: "A plain example, up to 120 characters." },
                  why: { type: "string", description: "Required for redo or removal, up to 120 characters." },
                  evidence: { type: "string", description: "Required when marking done, up to 200 characters." },
                  before: { type: "string", description: "A browse call id with a saved picture in this conversation." },
                  removed: { type: "boolean", description: "Keep this part as a ghost with its reason." }
              },
              required: ["id"],
              additionalProperties: false
          }
      },
      fresh: { type: "boolean", description: "Start the map over: the parts sent become the whole map." },
      contract: {
          type: "object",
          description: "For visible or behavior changes: what this extends or why it is new, proof, and a speed, size or cost target in the person's language; omit for questions and small fixes.",
          properties: {
              extends: { type: "string", description: "The existing thing this extends." },
              new_because: { type: "string", description: "The closest existing thing and why it does not fit." },
              proof: { type: "string", description: "A project check or a sentence explaining the check." },
              target: { type: "string", description: "The target for speed, size or cost work." },
              batch: {
                  type: "object",
                  description: "Optional batch for coordinated project work. Each item names a writable step with its own check. Start conversations using those step ids. If a pilot is required, join it, mark it done and run its check before starting the rest. Run the integrated check after marking all the pieces done.",
                  properties: {
                      integratedCheck: { type: "string", description: "A check command for the combined result, distinct from its piece checks, or verify full." },
                      items: { type: "object", minProperties: 1, maxProperties: MAX_STEPS, additionalProperties: {
                          type: "object", properties: {
                              requiredTools: { type: "array", items: { type: "string" }, description: "Installed catalog tool ids." },
                              requiredAccounts: { type: "array", items: { type: "string" }, description: "Connected AI subscription ids, such as claude or codex." },
                              repeatedPattern: { type: "boolean" },
                              failureCostHigh: { type: "boolean" }
                          }, additionalProperties: false
                      }}
                  },
                  required: ["integratedCheck", "items"], additionalProperties: false
              }
          },
          additionalProperties: false
      },
      size: { type: "string", enum: ["small", "normal", "risky"], description: "Work size, default small. Never lowered. A supplied contract covers this size, including an engine raise. After a boundary hold, state what it extends or why new and its proof in contract before retrying the action." },
      advance: { type: "boolean", description: "Finish the current step and start the next pending one." },
      evidence: { type: "string", description: "Required with advance: what you ran or looked at." },
      estimate: { type: "number", description: "For big work: the whole job's cost in US dollars at API price; at 150% Faber advises sticking to the plan and using cheaper helpers." }
  },
  additionalProperties: false
});

export const statusSchema = (): Record<string, unknown> => ({
  type: "object",
  properties: { text: { type: "string", description: "3 to 6 words, at most 50 characters." } },
  required: ["text"],
  additionalProperties: false
});
