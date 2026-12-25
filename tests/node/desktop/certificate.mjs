// A certificate no computer trusts, made for one run of a proof: `key.pem` and `cert.pem` in `place`, for 127.0.0.1. Git for
// Windows brings the program that makes it, not always in the same folder.
import { execFileSync } from 'node:child_process';
import { existsSync, writeFileSync } from 'node:fs';
import path from 'node:path';

export function selfSigned(place) {
  const openssl = ['Git/mingw64/bin', 'Git/usr/bin', 'OpenSSL/bin'].map((folder) => `C:/Program Files/${folder}/openssl.exe`).find((file) => existsSync(file));
  const config = path.join(place, 'openssl.cnf');
  writeFileSync(config, '[req]\ndistinguished_name = name\nx509_extensions = more\n[name]\n[more]\nsubjectAltName = IP:127.0.0.1\n');
  execFileSync(process.env.OPENSSL ?? openssl, ['req', '-x509', '-config', config, '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=localhost',
    '-keyout', path.join(place, 'key.pem'), '-out', path.join(place, 'cert.pem')], { stdio: 'ignore', env: { SystemRoot: process.env.SystemRoot ?? 'C:\\Windows', OPENSSL_CONF: config } });
}
