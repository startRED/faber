// Where a link or a picture points, as the exported file may say it.
import type { Paths } from './paths.ts';

/** A browser drops the spaces around an address and the tabs and line ends inside it before it reads the scheme. */
const inBrowser = (text: string): string => text.replace(/^[\0- ]+|(?<![\0- ])[\0- ]+$/g, '').replace(/[\t\n\r]/g, '');

/** The path without its percent signs; what is no longer text becomes the replacement character. */
const decodedPath = (text: string): string =>
  text.includes('%')
    ? Buffer.from(
        Buffer.from(text).toString('latin1').replace(/%([\da-fA-F]{2})/g, (_, hex: string) => String.fromCharCode(Number.parseInt(hex, 16))),
        'latin1',
      ).toString()
    : text;

/** Whether the link may stay a link: a web or mail address, or a place with no scheme. */
const clickable = (destination: string): boolean => {
  const [, scheme] = /^([a-z][a-z\d+.-]*):/i.exec(inBrowser(destination)) ?? [];
  return scheme === undefined || /^(?:https?|mailto)$/i.test(scheme);
};

const embeddedPicture = (destination: string, number: number): string => {
  const [, kind] = /^data:image\/(jpeg|gif|webp)/i.exec(destination) ?? [];
  const extension = kind?.toLowerCase() ?? 'png';
  return `image-${number}.${extension === 'jpeg' ? 'jpg' : extension}`;
};

/** The name that stands for bytes written inside an address, or null when it holds none. */
export const data = (text: string): string | null => {
  const address = inBrowser(text);
  if (!/^data:/i.test(address)) return null;
  return /^data:image\//i.test(address) ? embeddedPicture(address, 1) : 'attachment-1.bin';
};

const place = (destination: string, paths: Paths): string => {
  if (/^(?:https?:\/\/|mailto:)/i.test(destination)) return destination;
  const decoded = decodedPath(destination);
  const redacted = paths.redact(decoded);
  return redacted === decoded ? destination : redacted;
};

/** Where a link goes: `to` when it can be followed, else the `text` that says it. */
export const linkTarget = (destination: string, paths: Paths): { to: string } | { text: string } => {
  const to = place(destination, paths);
  return clickable(to) ? { to } : { text: data(decodedPath(to)) ?? to };
};

export const pictureName = (destination: string, number: number, paths: Paths): string => {
  const address = inBrowser(decodedPath(destination));
  return /^data:/i.test(address) ? embeddedPicture(address, number) : place(destination, paths);
};
