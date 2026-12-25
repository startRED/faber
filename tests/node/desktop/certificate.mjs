// A certificate no computer trusts, made for one run of a proof: `key.pem` and `cert.pem` in `place`, for 127.0.0.1. Git for
// Windows brings the program that makes it, not always in the same folder. `person` also makes one that says who somebody is,
// `person.pfx`, and gives it to this Windows account: only for a hosted machine.
import { execFileSync } from 'node:child_process';
import { existsSync, writeFileSync } from 'node:fs';
import path from 'node:path';

export function selfSigned(place, person = false) {
  const openssl = ['Git/mingw64/bin', 'Git/usr/bin', 'OpenSSL/bin'].map((folder) => `C:/Program Files/${folder}/openssl.exe`).find((file) => existsSync(file));
  const config = path.join(place, 'openssl.cnf');
  writeFileSync(config, '[req]\ndistinguished_name = name\nx509_extensions = more\n[name]\n[more]\nsubjectAltName = IP:127.0.0.1\n');
  const file = (name) => path.join(place, name);
  const run = (...args) => execFileSync(process.env.OPENSSL ?? openssl, args, { stdio: 'ignore', env: { SystemRoot: process.env.SystemRoot ?? 'C:\\Windows', OPENSSL_CONF: config } });
  const make = (name, key, cert) => run('req', '-x509', '-config', config, '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', `/CN=${name}`, '-keyout', file(key), '-out', file(cert));
  make('localhost', 'key.pem', 'cert.pem');
  if (!person) return;
  if (process.env.GITHUB_ACTIONS !== 'true') throw new Error('no certificate goes into a person\'s Windows');
  make('faber-proof', 'person.key', 'person.pem');
  run('pkcs12', '-export', '-inkey', file('person.key'), '-in', file('person.pem'), '-out', file('person.pfx'), '-passout', 'pass:throwaway');
  execFileSync('certutil', ['-user', '-f', '-p', 'throwaway', '-importpfx', 'My', file('person.pfx'), 'NoRoot'], { stdio: 'ignore' });
}
