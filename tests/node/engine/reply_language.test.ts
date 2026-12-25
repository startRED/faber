import assert from 'node:assert/strict';
import { test } from 'node:test';
import { languageNote, languageOf, withLanguageNote } from '../../../src/engine/reply_language.ts';

test('a message names its language, and English, code or logs name none', () => {
  const named: readonly (readonly [text: string, code: string | undefined, screen?: string])[] = [
    ['E ai como tá indo? e tbm corrija para o faber não responder na linguagem errada mais', 'pt-BR'],
    ['Faça com que o faber de mais liberdade e permissão aos agentes', 'pt-BR'],
    ['¿Puedes revisar la página de inicio y corregir el menú?', 'es'],
    ["Peux-tu corriger la page d'accueil et vérifier le menu sur mobile ?", 'fr'],
    ['Kannst du die Startseite prüfen und das Menü für das Handy ändern?', 'de'],
    ['Please fix the login page and check that the menu works on a phone', undefined],
    ['error[E0425]: cannot find value `x` in this scope --> src/main.rs:4:5', undefined],
    ['https://example.com/a/b?c=d', undefined],
    ['', undefined],
    ['vc consegue arrumar?', 'pt-BR'],
    ['Fix João', undefined],
    ['Please add a todo and fix the todo list', undefined],
    ['Fix the page at https://example.com/pt-br/como/pode', undefined],
    ['Please fix the sin and con functions', undefined],
    ['Open src/de/la/main.rs and fix it', undefined],
    ['Change es to en in config', undefined, 'es'],
    ['Fix le parser error', undefined, 'fr'],
    ['Corrige le menu, merci', 'fr', 'fr'],
    ['Corrige le menu', undefined, 'fr'],
    ['Fix the menu for João da Silva', undefined],
    ['Corrija o menu do João da Silva, por favor', 'pt-BR'],
    ['Bitte Fenster öffnen', 'de'],
    ['Fix the header, he wrote:\n> Corrija o menu da tela de login para mim', undefined],
    ['Pode continuar?', 'pt-BR', 'pt-BR'],
    ['Arruma a tela', 'pt-BR', 'pt-BR'],
    ['Pode continuar?', undefined, 'en'],
    ['Fix the o-ring', undefined, 'pt-BR'],
    ['Please fix the bug on the página de login', undefined],
    ['Deu esse erro, consegue ver?\n```\nError: the module is not found and the build is not done\n```', 'pt-BR'],
    ['Deu esse erro, consegue ver? Error: Cannot find module react, the stack is not there', 'pt-BR'],
  ];
  for (const [text, code, screen] of named) assert.equal(languageOf(text, screen), code, text);
});

test('a slash command goes out untouched, English gets no note, and the note says it is not the person', () => {
  assert.equal(withLanguageNote('/compact', 'Corrija o erro de login'), '/compact');
  assert.equal(withLanguageNote('Fix it', 'Fix the login page'), 'Fix it');
  const text = withLanguageNote('Corrija', 'Corrija o erro de login');
  assert.ok(text.startsWith('Corrija\n\n(From Faber, not the person: the person writes in Brazilian Portuguese.'), text);
  assert.ok(text.endsWith('in Brazilian Portuguese, also late in long work, whatever language the code, files, tools or helpers use.)'), text);
  assert.equal(languageNote('xx'), undefined);
});
