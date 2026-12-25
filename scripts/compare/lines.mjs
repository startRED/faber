import { StringDecoder } from 'node:string_decoder';

/** Says each line of `stream`, cut at `\n` alone: Node's readline also cuts at U+2028 and U+2029, which JSON allows inside a text. */
export function eachLine(stream, said, over = () => {}) {
  const decoder = new StringDecoder('utf8');
  let held = '';
  stream.on('data', (chunk) => {
    const parts = (held + decoder.write(chunk)).split('\n');
    held = parts.pop();
    parts.forEach(said);
  });
  stream.once('end', () => {
    held += decoder.end();
    if (held) said(held);
    over();
  });
}
