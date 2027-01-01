// What Faber gives Codex at a start, as the reply lists it: the developer instructions of the thread and what is added to them
// when it opens (`openPlainly` in opening.ts).
import type { GivenAtStart, Launch } from '../../contract/driver.ts';
import { isBlank, trim } from '../../lib/text.ts';
import { developerWords } from './params.ts';
import type { CodexDelivery, WordRules } from './rules.ts';

export const givenAtStart = (launch: Launch, delivery: CodexDelivery, rules: WordRules): GivenAtStart[] => {
  const { area, groupInstructions: group, resume, tuning } = launch;
  let words = tuning.benchPersonaOff ? '' : developerWords(area, launch, rules);
  const parts: GivenAtStart[] = [];
  for (const [kind, own] of [['group', group], ['modelInstructions', launch.modelInstructions?.text]] as const) {
    if (!own || !words.includes(own)) continue;
    words = words.replace(own, () => '');
    parts.push({ kind, text: own });
  }
  if (!isBlank(words)) parts.unshift({ kind: 'instructions', text: trim(words) });
  if (area === 'project' && delivery.startCard !== undefined) parts.push({ kind: 'card', text: delivery.startCard });
  const skills = [delivery.projectSkillDescriptions, delivery.skillInstructions].filter((part) => part !== undefined);
  if (skills.length > 0) parts.push({ kind: 'skills', text: skills.join('\n\n') });
  // Only a new thread takes the guide's line with its instructions; a resumed one hears it in a message.
  if (resume === undefined && delivery.guideNote !== undefined) parts.push({ kind: 'guide', text: delivery.guideNote });
  if (!delivery.ownConfig && delivery.codexInstructions !== undefined) parts.push({ kind: 'projectFile', text: delivery.codexInstructions });
  return parts;
};
