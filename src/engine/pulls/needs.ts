// What following a pull request needs from a lane whose port does not say it yet.
// contract-request: it belongs in `Conversations` (lane chats).

export interface PullNeeds {
  /** Its pull request was merged or closed: it is put away, when nothing keeps it. */
  archiveFinished(conversation: string): Promise<void>;
}
export const NONE: PullNeeds = { archiveFinished: async () => {} };
