# The phone as a remote, over Tailscale

Status: idea. The owner asked for it on 2026-12-31 (use Faber and manage his work from anywhere, better than the makers'
own remotes, Tailscale preferred) and chose to keep it for later. The design below is an AI proposal. It belongs to
phase 7 of the [plan](../product/README.md#phases).

## What the person gets

Faber keeps working on the PC. The phone opens a screen of its own, at an address only the person's devices reach, added
to the home screen like an app. No server of ours, no new account, no app store.

It is made for deciding quickly, never the desktop screen squeezed:

- **Needs you:** questions and permissions of every project in one queue, with big buttons.
- **Running now:** what each AI is doing, with stop and send a message.
- **Ready to see:** the result, before and after pictures and what was checked, before any code.
- **New request:** text, voice or a photo, with each AI's quota in view.

## Why in Faber

Read on the makers' pages on 2026-12-31; read them again before building.

- [Claude Code](https://code.claude.com/docs/en/remote-control), [Codex](https://learn.chatgpt.com/docs/remote-connections)
  and [Antigravity](https://antigravity.google/docs/remote-control) each have a remote with phone notices, for their own
  AI only.
- [T3 Code](https://t3.codes/docs/remote-access.md) already joins several AIs and works over Tailscale, so that alone is
  no advantage. A [guide to it](https://t3code.org/guides/t3-connect) says background notices need its T3 Connect
  account; Faber's would not.

## What exists today

Checked on `origin/dev` at `c8e4d2609`.

- No remote access. The screen talks to the engine over a message port inside the app: `src/desktop/main.ts`,
  `src/desktop/preload.cjs`, `ui/shell.ts`.
- The command line reaches the engine over a pipe of the Windows user: `src/channel/server.ts`.
- An update of a streaming reply carries only what changed: `src/host/feed.ts`.
- The window is never narrower than 720 px, unless the display is: `src/desktop/window.ts`.

## Smallest version worth building

1. **See and answer:** live conversations, questions, permissions, stop, send a message.
2. **Notices:** "needs you" and "finished", with the phone locked.
3. **Start work:** choose the project and the AI; voice and photos.
4. **See the result:** open on the phone the site or app the AI is making.

Steps 1 and 2 already give "from anywhere".

How: Faber listens on `127.0.0.1` only, off until turned on, and
[Tailscale Serve](https://tailscale.com/docs/features/tailscale-serve) gives it HTTPS inside the person's network.
Notices are Web Push. Tailscale is the person's own install, never bundled.

## Limits and risks

- Whoever controls Faber controls the PC. Each phone is paired by a QR code and removable at once; the Tailscale identity
  header is not enough, since a local program can forge it. The phone gets a short list of allowed commands; sign-ins,
  accounts and full access change only on the PC. Two security reviews (R146).
- The PC must be on, awake and running Faber.
- Tailscale must be active on the phone, and Android keeps one VPN at a time.
- Turning on HTTPS publishes the PC's and the network's names in a public certificate log; the screen says so first.
- Notices pass through Google's or Apple's push service, encrypted. On an iPhone they need the page on the home screen,
  and have no action buttons.
- For other people Tailscale is one more step. A way without it needs a server of ours, which costs money: the owner's call.

## How we would know it works

With the PC locked and the phone on mobile data, a question reaches the phone, is answered there, and the work goes on. A
device that is not paired gets nothing. With the remote off, Faber opens no port and uses no more memory than before.
