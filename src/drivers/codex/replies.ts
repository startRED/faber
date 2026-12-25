// What Codex reads back when a request of its own is answered, where it is not the usual `{decision}`: a question, a grant of
// more permissions, and an MCP server's form (`mcpServer/elicitation/request`).
import { at, isObject, list, str, text } from '../json.ts';
import { trim } from '../text.ts';
import { keys, said } from './fields.ts';
import { questionAnswers, questionCard } from './questions.ts';
import type { Asked, Question } from './questions.ts';

// contract-request: both names belong to src/core/events.ts (engine-core/src/events.rs); the engine reads them too.
/** How the card of a server's own yes or no is named: `mcp__<server>` and this. */
export const FORM_TOOL = '__elicitation';
/** On such a card, the tool call Codex asks to approve, when that is what the form is. */
export const TOOL_CALL = 'toolCall';
export const PERMISSIONS = 'item/permissions/requestApproval';
export const ELICITATION = 'mcpServer/elicitation/request';

interface Choice {
  readonly label: string;
  readonly value: unknown;
}
/** One field of a form shown as a question: the property and the text it was asked with. */
interface Field {
  readonly name: string;
  readonly text: string;
  readonly kind: string;
  readonly choices: readonly Choice[];
  readonly required: boolean;
}

/** How the answer to a card is written. */
export type CardReply =
  | { readonly kind: 'questions'; readonly asked: readonly Asked[] }
  /** The permissions asked for, granted as they are or not at all, for this turn. */
  | { readonly kind: 'grant'; readonly permissions: unknown }
  | { readonly kind: 'form'; readonly fields: readonly Field[] }
  /** A form that is only a yes or no: accepted with this content. */
  | { readonly kind: 'accept'; readonly content: unknown };

/** The card's answer to a request with no shape of its own. */
export const decision = (allow: boolean): unknown => ({ decision: allow ? 'accept' : 'decline' });

/** How a request Faber will not show is refused, in the shape its method reads. */
export const refusal = (method: string): unknown => {
  if (method === PERMISSIONS) return { permissions: {}, scope: 'turn' };
  return method === ELICITATION ? { action: 'decline', content: null, _meta: null } : decision(false);
};
const accepted = (content: unknown): unknown => ({ action: 'accept', content, _meta: null });

/** The answer for a card the person allowed or not; `chosen` is what they picked on a question card. */
export const cardAnswer = (reply: CardReply, allow: boolean, chosen?: unknown): unknown => {
  switch (reply.kind) {
    case 'questions':
      return questionAnswers(reply.asked, allow ? chosen : undefined);
    case 'grant': {
      if (!allow) return refusal(PERMISSIONS);
      const asked = isObject(reply.permissions) ? Object.entries(reply.permissions) : [];
      return { permissions: Object.fromEntries(asked.filter(([, value]) => value !== null)), scope: 'turn' };
    }
    case 'accept':
      return allow ? accepted(reply.content) : refusal(ELICITATION);
    case 'form': {
      const content = allow ? filledForm(reply.fields, chosen) : undefined;
      return content === undefined ? refusal(ELICITATION) : accepted(content);
    }
  }
};
/** The answer when the reply ended with the card still open. */
export const cardDropped = (reply: CardReply): unknown => cardAnswer(reply, false);

const typed = (field: Field, words: string): unknown => {
  const choice = field.choices.find((one) => one.label === words);
  if (choice) return choice.value;
  if (field.choices.length > 0) return undefined;
  if (field.kind === 'string') return words;
  const whole = field.kind === 'integer' ? /^[+-]?\d+$/ : /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i;
  const value = whole.test(words) ? Number(words) : Number.NaN;
  const fits = field.kind === 'integer' ? Number.isSafeInteger(value) : Number.isFinite(value);
  return fits ? value : undefined;
};
/** The content of an accepted form; undefined when a required field is empty or a number is not one. */
const filledForm = (fields: readonly Field[], reply: unknown): Record<string, unknown> | undefined => {
  const content: Record<string, unknown> = {};
  for (const field of fields) {
    const words = said(at(reply, field.text));
    if (words === undefined) {
      if (field.required) return undefined;
      continue;
    }
    const value = typed(field, trim(words));
    if (value === undefined) return undefined;
    content[field.name] = value;
  }
  return content;
};

const choicesOf = (schema: unknown): readonly Choice[] => {
  const oneOf = at(schema, 'oneOf');
  if (Array.isArray(oneOf)) {
    return oneOf.flatMap((option) => {
      const label = str(at(option, 'title'));
      return label === undefined ? [] : [{ label, value: at(option, 'const') }];
    });
  }
  const names = list(at(schema, 'enumNames'));
  return list(at(schema, 'enum')).flatMap((value, i) => {
    const label = str(names[i]) ?? str(value);
    return label === undefined ? [] : [{ label, value }];
  });
};
/** A field's own words: its title and what it explains. */
const wordsOf = (name: string, schema: unknown): string => {
  const words = [at(schema, 'title'), at(schema, 'description')].flatMap((part) => said(part) ?? []);
  return words.length === 0 ? name : words.join('\n');
};

export interface FormCard {
  readonly tool: string;
  readonly input: unknown;
  readonly reply: CardReply;
}

/**
 * The card for an MCP server's form: the tool name, the card's input and how to answer it. Undefined when the form is not
 * simple (a web address to open, lists, nested values, several yes-or-no fields): that one is declined.
 */
export const elicitationCard = (params: unknown): FormCard | undefined => {
  const schema = at(params, 'requestedSchema');
  const properties = at(schema, 'properties');
  if (at(params, 'mode') !== 'form' || !isObject(properties)) return undefined;
  const names = keys(properties);
  const only = names.length === 1 ? names[0] : undefined;
  if (names.length === 0) return yesOrNo(params, undefined, {});
  if (only !== undefined && at(properties[only], 'type') === 'boolean') {
    return yesOrNo(params, wordsOf(only, properties[only]), { [only]: true });
  }
  return questionsForm(params, names, properties, list(at(schema, 'required')));
};

/** `field`: the person answers the field too, so its own words are on the card beside the message. */
const yesOrNo = (params: unknown, field: string | undefined, content: unknown): FormCard => {
  const input: Record<string, unknown> = { message: text(at(params, 'message')) };
  if (field !== undefined) input['field'] = field;
  // Codex sends its approval of one MCP tool call as a form: which tool, and with what, comes in `_meta`. Never one with a
  // field: that is a server's own question, whatever its `_meta` says.
  const meta = at(params, '_meta');
  if (field === undefined && at(meta, 'codex_approval_kind') === 'mcp_tool_call') {
    input[TOOL_CALL] = {
      title: at(meta, 'tool_title'),
      description: at(meta, 'tool_description'),
      arguments: at(meta, 'tool_params_display') ?? at(meta, 'tool_params'),
    };
  }
  return { tool: `mcp__${text(at(params, 'serverName'))}${FORM_TOOL}`, input, reply: { kind: 'accept', content } };
};

const questionsForm = (params: unknown, names: readonly string[], properties: unknown, required: readonly unknown[]): FormCard | undefined => {
  const header = text(at(params, 'serverName'));
  const message = text(at(params, 'message'));
  const open: Omit<Field, 'text'>[] = [];
  const questions: unknown[] = [];
  for (const name of names) {
    const schema = at(properties, name);
    const kind = text(at(schema, 'type'));
    if (!['string', 'number', 'integer'].includes(kind)) return undefined;
    const choices = choicesOf(schema);
    const options = choices.map(({ label }) => ({ label, description: '' }));
    questions.push({ id: name, question: `${message}\n${wordsOf(name, schema)}`, header, options });
    open.push({ name, kind, choices, required: required.includes(name) });
  }
  const card = questionCard({ questions });
  if (!card) return undefined;
  const fields = open.map((field, i) => ({ ...field, text: (card.asked[i] as Asked).text }));
  return {
    tool: 'AskUserQuestion',
    input: { questions: card.questions.map((question, i) => marked(question, fields[i] as Field)) },
    reply: { kind: 'form', fields },
  };
};
/** `only`: a listed value is the only answer. */
const marked = (question: Question, field: Field): unknown => ({
  ...question,
  ...(field.choices.length > 0 ? { only: true } : field.kind === 'string' ? {} : { number: field.kind }),
  ...(field.required ? {} : { optional: true }),
});
