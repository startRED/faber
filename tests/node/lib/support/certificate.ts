// A certificate nobody trusts, made for one test: no private key is kept in the repository.
import { generateKeyPairSync, sign } from 'node:crypto';

const der = (tag: number, ...parts: Uint8Array[]): Buffer => {
  const body = Buffer.concat(parts);
  const size = body.length < 128 ? [body.length] : body.length < 256 ? [0x81, body.length] : [0x82, body.length >> 8, body.length & 0xff];
  return Buffer.concat([Buffer.from([tag, ...size]), body]);
};
const list = (...parts: Uint8Array[]): Buffer => der(0x30, ...parts);
const ECDSA_SHA256 = list(Buffer.from('06082a8648ce3d040302', 'hex'));
const NAMES_OF_HOSTS = Buffer.from('0603551d11', 'hex');

export function certificateFor(...hosts: string[]): { key: string; cert: string } {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const name = list(der(0x31, list(Buffer.from('0603550403', 'hex'), der(0x0c, Buffer.from('test')))));
  const time = (year: string): Buffer => der(0x17, Buffer.from(`${year}0101000000Z`));
  const names = list(NAMES_OF_HOSTS, der(0x04, list(...hosts.map((host) => der(0x82, Buffer.from(host))))));
  const signed = list(
    der(0xa0, der(0x02, Buffer.from([2]))), der(0x02, Buffer.from([1])), ECDSA_SHA256, name, list(time('20'), time('49')), name,
    publicKey.export({ type: 'spki', format: 'der' }), der(0xa3, list(names)),
  );
  const whole = list(signed, ECDSA_SHA256, der(0x03, Buffer.from([0]), sign('sha256', signed, privateKey)));
  return {
    key: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    cert: `-----BEGIN CERTIFICATE-----\n${whole.toString('base64').replace(/.{64}/g, '$&\n').trimEnd()}\n-----END CERTIFICATE-----\n`,
  };
}
