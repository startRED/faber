// What the person allowed a site in one profile of the browser: a certificate this computer does not trust, their place on
// the map, notifications. It is kept with the profile and goes when the profile is cleared.
export interface Trust {
  /** Whether the person went on past this certificate of `host`; another certificate is asked about again. */
  passes(host: string, fingerprint: string): boolean;
  pass(host: string, fingerprint: string): void;
  /** What they answered the site of `address` about `what`; undefined when they were not asked. The same name without
   * protection is another site: anybody on the network could answer for it. */
  answer(address: string, what: string): boolean | undefined;
  decide(address: string, what: string, allowed: boolean): void;
  clear(): void;
}

export function createTrust(): Trust {
  const certificates = new Set<string>();
  const answers = new Map<string, boolean>();
  const key = (address: string, what: string) => `${what} ${URL.canParse(address) ? new URL(address).origin : address}`;
  return {
    passes: (host, fingerprint) => certificates.has(`${host} ${fingerprint}`),
    pass: (host, fingerprint) => void certificates.add(`${host} ${fingerprint}`),
    answer: (address, what) => answers.get(key(address, what)),
    decide: (address, what, allowed) => void answers.set(key(address, what), allowed),
    clear() {
      certificates.clear();
      answers.clear();
    },
  };
}

/** Failures nobody goes past: the site's own owner took the certificate back, or it is not the one it promised. */
const FINAL = new Set(['net::ERR_CERT_REVOKED', 'net::ERR_SSL_PINNED_KEY_NOT_IN_CERT_CHAIN', 'net::ERR_CERT_KNOWN_INTERCEPTION_BLOCKED']);
export const mayPass = (error: string): boolean => !FINAL.has(error.startsWith('net::') ? error : `net::${error}`);
