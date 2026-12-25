// The loopback release host of the setup scenarios (testkit/src/server.rs): the release description and one zipped program.
// The program is a small launcher, compiled here, that runs the fake CLI as the Rust one served a copy of fake-cli.exe.
// Anything else asked for is written down as unexpected.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { crc32 } from 'node:zlib';
import type { Ctx } from './app.ts';

/** The asset the engine looks for on Windows x86-64. */
const ASSET = 'codex-x86_64-pc-windows-msvc.exe.zip';

/** Where Antigravity's manifest sends the download, inside the folder the engine accepts. */
export const AGY_PROGRAM = '/antigravity-public/antigravity-cli/1.0.0-replay/windows-x64/cli_windows_x64.exe';

const LAUNCHER = (node: string, script: string) => `using System;
using System.Diagnostics;
using System.IO;
using System.Threading;
class Launcher {
  static void Pump(Stream from, Stream to, bool close) {
    var buffer = new byte[65536];
    try {
      int read;
      while ((read = from.Read(buffer, 0, buffer.Length)) > 0) { to.Write(buffer, 0, read); to.Flush(); }
    } catch (IOException) { }
    if (close) try { to.Close(); } catch (IOException) { }
  }
  static int Main() {
    var line = Environment.CommandLine;
    var end = line.StartsWith("\\"") ? line.IndexOf('"', 1) + 1 : line.IndexOf(' ');
    var rest = end <= 0 || end >= line.Length ? "" : line.Substring(end);
    var start = new ProcessStartInfo(@"${node}", "\\"" + @"${script}" + "\\" " + rest);
    start.UseShellExecute = false;
    start.RedirectStandardInput = start.RedirectStandardOutput = start.RedirectStandardError = true;
    var child = Process.Start(start);
    var input = new Thread(() => Pump(Console.OpenStandardInput(), child.StandardInput.BaseStream, true));
    input.IsBackground = true;
    input.Start();
    var output = new Thread(() => Pump(child.StandardOutput.BaseStream, Console.OpenStandardOutput(), false));
    var error = new Thread(() => Pump(child.StandardError.BaseStream, Console.OpenStandardError(), false));
    output.Start();
    error.Start();
    child.WaitForExit();
    output.Join();
    error.Join();
    return child.ExitCode;
  }
}`;

function launcher(ctx: Ctx): Buffer {
  const source = path.join(ctx.sandbox.tmp, 'launcher.cs');
  const program = path.join(ctx.sandbox.tmp, 'launcher.exe');
  writeFileSync(source, LAUNCHER(process.execPath, path.join(import.meta.dirname, 'fake-cli.ts')));
  const compiler = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'Microsoft.NET/Framework64/v4.0.30319/csc.exe');
  execFileSync(compiler, ['/nologo', '/target:exe', `/out:${program}`, source], { windowsHide: true, stdio: 'pipe' });
  return readFileSync(program);
}

/** A zip holding one stored file, like the official release asset. */
function zipOf(name: string, payload: Buffer): Buffer {
  const title = Buffer.from(name);
  const sum = crc32(payload);
  const header = (signature: number, size: number) => {
    const out = Buffer.alloc(size);
    out.writeUInt32LE(signature, 0);
    return out;
  };
  const local = header(0x04034b50, 30);
  local.writeUInt16LE(20, 4);
  local.writeUInt32LE(sum, 14);
  local.writeUInt32LE(payload.length, 18);
  local.writeUInt32LE(payload.length, 22);
  local.writeUInt16LE(title.length, 26);
  const central = header(0x02014b50, 46);
  central.writeUInt16LE(20, 4);
  central.writeUInt16LE(20, 6);
  central.writeUInt32LE(sum, 16);
  central.writeUInt32LE(payload.length, 20);
  central.writeUInt32LE(payload.length, 24);
  central.writeUInt16LE(title.length, 28);
  const end = header(0x06054b50, 22);
  end.writeUInt16LE(1, 8);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(central.length + title.length, 12);
  end.writeUInt32LE(local.length + title.length + payload.length, 16);
  return Buffer.concat([local, title, payload, central, title, end]);
}

export type Release = { origin: string; payload: Buffer; requests: string[]; close: () => void };

export async function serveRelease(ctx: Ctx): Promise<Release> {
  const payload = launcher(ctx);
  const archive = zipOf(ASSET.replace(/\.zip$/, ''), payload);
  const digest = createHash('sha256').update(archive).digest('hex');
  const requests: string[] = [];
  let origin = '';
  const server = createServer((request, response) => {
    const asked = request.url ?? '/';
    requests.push(asked);
    const release = JSON.stringify({ tag_name: 'setup-replay', assets: [{ name: ASSET, browser_download_url: `${origin}/codex.zip`, digest: `sha256:${digest}` }] });
    const manifest = JSON.stringify({ version: '1.0.0-replay', url: `${origin}${AGY_PROGRAM}`, sha512: createHash('sha512').update(payload).digest('hex') });
    const body = asked === '/releases/latest' || asked === '/' ? release : asked === '/codex.zip' ? archive
      : /^\/manifests\/windows_(amd64|arm64)\.json$/.test(asked) ? manifest : asked === AGY_PROGRAM ? payload : undefined;
    response.writeHead(body === undefined ? 404 : 200, { 'content-type': asked === '/codex.zip' || asked === AGY_PROGRAM ? 'application/octet-stream' : 'application/json', connection: 'close' });
    response.end(body ?? 'not found');
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  return { origin, payload, requests, close: () => server.close() };
}
