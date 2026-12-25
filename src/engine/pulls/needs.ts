// What following a pull request needs from lanes whose ports do not say it yet.
// contract-request: the first belongs in `Waits`, the second in `Goals`, the third in `Conversations` (lane chats).

export interface PullNeeds {
  /** What the conversation declared it waits for happened: it goes on with `cause`, or shows why it cannot. */
  returnFromWait(conversation: string, cause: string): void;
  /** A turn Faber would have sent by itself was refused for lack of the day's money: the latest reply says so. */
  goalCapped(conversation: string): void;
  /** Its pull request was merged or closed: it is put away, when nothing keeps it. */
  archiveFinished(conversation: string): Promise<void>;
}
export const NONE: PullNeeds = { returnFromWait: () => {}, goalCapped: () => {}, archiveFinished: async () => {} };
