// The interrupt of a hosted search that went quiet. It has no force-stop deadline: the CLI can have moved past the search,
// and any sign that it did calls the interrupt off.
import type { EngineEvent, QuietSearchInterrupt } from '../contract.ts';
import { at, list, str } from '../json.ts';
import { failureReason } from '../pending/failure.ts';
import { messageStarts } from './reader.ts';

export class QuietSearch {
  #out: { readonly id: string; readonly search: QuietSearchInterrupt; acknowledged: boolean } | undefined;

  get out(): boolean {
    return this.#out !== undefined;
  }
  sent(id: string, search: QuietSearchInterrupt): void {
    this.#out = { id, search, acknowledged: false };
  }
  callOff(): void {
    this.#out = undefined;
  }
  /** Takes the CLI's receipt; it counts only when nothing written meanwhile is still queued. */
  answer(response: unknown): boolean {
    if (!this.#out || this.#out.id !== str(at(response, 'request_id'))) return false;
    const queued = at(response, 'response', 'still_queued');
    this.#out.acknowledged = at(response, 'subtype') === 'success' && Array.isArray(queued) && list(queued).length === 0;
    return true;
  }
  /** A line that shows new work: the main thread asks again, or a tool wants an answer. */
  line(msg: unknown, writing: boolean): void {
    const asks = at(msg, 'type') === 'control_request' && ['can_use_tool', 'mcp_message'].includes(str(at(msg, 'request', 'subtype')) ?? '');
    if (writing || asks || messageStarts(msg)) this.callOff();
  }
  event(event: EngineEvent): void {
    if (!this.#out) return;
    const { tool } = this.#out.search;
    const other = event.type === 'tool' && event.id !== tool;
    const found = event.type === 'toolResult' && event.id === tool && event.ok;
    if (other || found || event.type === 'text' || event.type === 'thinking') this.callOff();
  }
  /** The turn ended: was it this interrupt that ended it? */
  finished(result: unknown): void {
    const out = this.#out;
    this.callOff();
    const why = failureReason(str(at(result, 'terminal_reason')), str(at(result, 'subtype')));
    if (out?.acknowledged && why === 'reason.interrupted') out.search.check('confirmed');
  }
}
