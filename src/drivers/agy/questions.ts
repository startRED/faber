// The forms agy asks with (`elicitation/create`): as the card the screen shows, and the card's answer as the form's fields.
import { at, isObject, type Json, list, str, text } from '../json.ts';

export interface Field {
  /** The field's name in the form (`q1`). */
  readonly name: string;
  /** What the card shows for it. */
  readonly text: string;
  readonly choices: readonly { readonly value: string; readonly label: string }[];
  /** The field that takes other words, when the form has one. */
  readonly other?: string;
}

const byText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** The fields of a form that offer choices; none when the reader cannot show it. */
export const fieldsOf = (params: unknown): Field[] => {
  const properties = at(params, 'requestedSchema', 'properties');
  if (!isObject(properties)) return [];
  const fields: Field[] = [];
  for (const name of Object.keys(properties).sort(byText)) {
    const property = properties[name];
    if (!Array.isArray(at(property, 'oneOf'))) continue;
    const asked = text(at(property, 'title'));
    // An answer comes back under the words of its question, so no two may read the same.
    let shown = asked;
    for (let n = 2; fields.some((field) => field.text === shown); n++) shown = `${asked} (${n})`;
    const other = `${name}_other`;
    const choices = list(at(property, 'oneOf')).flatMap((one) => {
      const [value, label] = [str(at(one, 'const')), str(at(one, 'title'))];
      return value === undefined || label === undefined ? [] : [{ value, label }];
    });
    fields.push({ name, text: shown, choices, ...(Object.hasOwn(properties, other) && { other }) });
  }
  return fields;
};

export const card = (fields: readonly Field[]): Json => ({
  questions: fields.map((field) => ({
    question: field.text,
    header: '',
    multiSelect: false,
    options: field.choices.map(({ label }) => ({ label, description: '' })),
    // Only a form with a field of its own for other words takes them.
    only: field.other === undefined,
  })),
});

/** `reply` maps each shown question to the chosen label or free text. Nothing when no field got an answer. */
export const contentOf = (fields: readonly Field[], reply: unknown): Json | undefined => {
  const content: Json = {};
  for (const { name, text: shown, choices, other } of fields) {
    const answer = text(at(reply, shown));
    if (answer.trim() === '') continue;
    const chosen = choices.find(({ label }) => label === answer);
    if (chosen) content[name] = chosen.value;
    else if (other !== undefined) content[other] = answer;
  }
  return Object.keys(content).length > 0 ? content : undefined;
};
