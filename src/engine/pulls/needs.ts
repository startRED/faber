// What following a pull request needs from lanes whose ports do not say it yet.
// contract-request: the first belongs in `Goals`, the second in `Conversations` (lane chats).

export interface PullNeeds {
  /** A turn Faber would have sent by itself was refused for lack of the day's money: the latest reply says so. */
  goalCapped(conversation: string): void;
  /** Its pull request was merged or closed: it is put away, when nothing keeps it. */
  archiveFinished(conversation: string): Promise<void>;
}
export const NONE: PullNeeds = { goalCapped: () => {}, archiveFinished: async () => {} };
