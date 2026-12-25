// The page that says where the move stands: every command, and what the comparison found of it.
const GROUPS = [
  ['equal', 'Equal', 'the same answers from both, a good one among them, in every step of every case. What is said meanwhile and saved is compared by whole cases, above'],
  ['refusals', 'Equal, refusals only', 'only refusals were compared: what it does when it works is not proven'],
  ['different', 'Different', 'the first difference is shown'],
  ['missing', 'Not written yet', 'the TypeScript engine says the command, or a piece it needs, is still to come'],
  ['unreached', 'Not reached', 'its case broke before it'],
  ['none', 'No case yet', 'no case calls it'],
];
const cell = (text) => String(text).replaceAll('|', '\\|').replace(/[\r\n`]+/g, ' ').slice(0, 170);

/** `known` is commands.json, `tally` what `judge` gathered, `run` how the run went. */
export function table(known, tally, run) {
  const rows = [...known.commands.map((one) => one.name), ...(known.testOnly ?? [])].map((name) => {
    const { state = 'none', answered, why } = tally.get(name) ?? {};
    const group = state === 'equal' && !answered ? 'refusals' : state;
    const said = [];
    if (why?.where !== undefined) said.push(`${why.case} at ${cell(why.where)}: Rust ${cell(why.a)}, TypeScript ${cell(why.b)}`);
    else if (why) said.push(why.case);
    if (why?.after) said.push(`may follow from ${why.after}, not written yet`);
    if (known.uncovered[name]) said.push(known.uncovered[name]);
    if (known.testOnly?.includes(name)) said.push('exists only in test builds');
    return { name, group, said: said.join('; ') };
  });
  const of = (key) => rows.filter((row) => row.group === key);
  return [
    '# Every command, Rust against TypeScript', '',
    `Written by \`node scripts/compare/run.mjs --engine golden --table <this file>\` on ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC. Do not edit.`,
    `Host: ${run.host}${run.commit ? ` at ${run.commit}` : ''}. ${run.equal} of ${run.cases} cases are equal from end to end (answers, events, what the AIs were sent, files, git).`, '',
    '| Group | Commands | What it means |', '| --- | --- | --- |',
    ...GROUPS.map(([key, title, means]) => `| ${title} | ${of(key).length} | ${means} |`), `| All | ${rows.length} | |`,
    ...GROUPS.filter(([key]) => of(key).length).flatMap(([key, title]) => (of(key).some((row) => row.said)
      ? ['', `## ${title}`, '', '| Command | Why |', '| --- | --- |', ...of(key).map((row) => `| ${row.name} | ${row.said} |`)]
      : ['', `## ${title}`, '', of(key).map((row) => row.name).join(', ')])), '',
  ].join('\n');
}
