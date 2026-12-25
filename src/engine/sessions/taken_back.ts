// What the person takes back while a session is getting ready. Its start asks these counts before it reads and once more right
// before it opens, with nothing waiting in between: one that moved means that what it read may be no longer true.

type Project = string | undefined;
const more = (counts: Map<Project, number>, of: Project): void => void counts.set(of, (counts.get(of) ?? 0) + 1);

/** One start's budget for all saves and reads of the project's rules, in milliseconds. */
export const RULE_WAIT = 10_000;

export class Takings {
  readonly #servers = new Map<Project, number>();
  readonly #notes = new Map<Project, number>();
  readonly #saving = new Set<{ readonly project: string; readonly over: Promise<void> }>();
  /** A tool server is off or gone. In every project, and in Chat, without `project`. */
  serverGone(project: Project): void {
    more(this.#servers, project);
  }
  /** The notes of the project are others now. Most say nothing of what nobody may touch, so a start only reads its rules again. */
  notesChanged(project: string): void {
    more(this.#notes, project);
  }
  /** The notes of the project are being saved, until the answer is called: what is read of them now may be old a moment later. */
  saves(project: string): () => void {
    const { promise: over, resolve } = Promise.withResolvers<void>();
    const save = { project, over };
    this.#saving.add(save);
    return () => {
      this.#saving.delete(save);
      resolve();
    };
  }
  /** The end of a save under way. There may be another one after it. */
  saving(project: Project): Promise<void> | undefined {
    return [...this.#saving].find((save) => save.project === project)?.over;
  }
  servers(project: Project): number {
    const everywhere = this.#servers.get(undefined) ?? 0;
    return project === undefined ? everywhere : everywhere + (this.#servers.get(project) ?? 0);
  }
  notes(project: Project): number {
    return this.#notes.get(project) ?? 0;
  }
}
