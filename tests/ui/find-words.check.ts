import { findWords } from '../../ui/find-words.ts';
import { check, deepEqual } from './check.ts';

const rows = [
  'Playwright testa sites e telas em um navegador de verdade',
  'Remotion cria vídeos com código',
  'Um site bonito de portfólio',
  'Banco de dados com SQL',
  'Drops the text of a video',
];
const found = (query: string) => findWords(rows, query, (row) => row).map((row) => rows.indexOf(row));

check('find words: a request in plain words finds what does it, whatever its accents, order or small words', () => {
  deepEqual(found('testar meu site'), [0], 'both words, in another form');
  deepEqual(found('quero criar um video'), [1], '"quero" and "um" say nothing, and "video" finds "vídeos"');
  deepEqual(found('VÍDEO'), [1, 4], 'the whole phrase, with or without its accent');
  deepEqual(found('banco de dados'), [3]);
  deepEqual(found(''), [0, 1, 2, 3, 4], 'no words, every row');
  deepEqual(found('para o meu'), [], 'words that say nothing find nothing by themselves');
  deepEqual(found('kubernetes'), []);
});
