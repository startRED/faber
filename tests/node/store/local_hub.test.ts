import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  best,
  compression,
  grouped,
  mixture,
  type Network,
  offers,
  partsOf,
  repository,
  search,
  SITE,
  versions,
} from '../../../src/store/local_models/hub.ts';

const file = (path: string, gb: number) => {
  const sum = [...Buffer.from(path)].reduce((a, b) => a + b, 0).toString(16).padStart(64, '0');
  return { rfilename: path, size: Math.round(gb * 1e9), lfs: { sha256: sum } };
};

test('an address or a name is a model and a search is not', () => {
  for (const text of ['https://huggingface.co/maker/Big-35B-GGUF/tree/main', 'hf.co/maker/Big-35B-GGUF', ' maker/Big-35B-GGUF '])
    assert.equal(repository(text), 'maker/Big-35B-GGUF', text);
  for (const text of ['big coder', 'maker', 'https://elsewhere.com/maker/model', 'a/b/c', '../model', 'maker/..', `a/${'x'.repeat(97)}`])
    assert.equal(repository(text), undefined, text);
});

test('a page becomes whole versions with checked addresses', () => {
  const sha = 'a'.repeat(40);
  const page = {
    sha,
    siblings: [
      file('Q4/Big-UD-Q4_K_S-00002-of-00002.gguf', 11.5),
      file('Q4/Big-UD-Q4_K_S-00001-of-00002.gguf', 22.6),
      file('Big-Q8_0.gguf', 60),
      file('mmproj-F16.gguf', 1),
      file('Big-Q6_K-00001-of-00003.gguf', 9),
      { rfilename: 'Big-Q5_K_M.gguf', size: 5 },
      file('../Big-Q2_K.gguf', 1),
      file('README.md', 0.1),
    ],
  };
  const groups = grouped(page, 'maker/Big', SITE);
  assert.deepEqual([...groups.keys()], ['Q8_0', 'UD-Q4_K_S']);
  const parts = groups.get('UD-Q4_K_S') ?? [];
  assert.equal(parts[0]?.url, `https://huggingface.co/maker/Big/resolve/${sha}/Q4/Big-UD-Q4_K_S-00001-of-00002.gguf`);
  assert.ok(parts[1]?.path.includes('00002-of'));
  const twins = { siblings: [file('One-Q4_K_M.gguf', 1), file('Two-Q4_K_M.gguf', 2), file('One-Q8_0.gguf', 3)] };
  assert.deepEqual([...grouped(twins, 'maker/Two', SITE).keys()], ['One-Q4_K_M', 'Q8_0', 'Two-Q4_K_M']);
  const odd = grouped({ siblings: [file('a b#?%-Q4_0.gguf', 1)] }, 'm/n', SITE);
  assert.equal(odd.get('Q4_0')?.[0]?.url, `${SITE}/m/n/resolve/main/a%20b%23%3F%25-Q4_0.gguf`);
});

test('the best version is the largest that fits well', () => {
  const version = (name: string, size: number, fit: 'good' | 'tight' | 'no') => ({ name, size, fit });
  assert.equal(best([version('BF16', 90, 'good'), version('Q8_0', 60, 'tight'), version('Q6_K', 40, 'good'), version('Q4_K_M', 30, 'good')]), 2);
  const slow = [version('Q8_0', 60, 'no'), version('Q6_K', 40, 'tight'), version('Q4_K_M', 30, 'tight'), version('Q2_K', 9, 'tight')];
  assert.equal(best(slow), 2);
  assert.equal(best(slow.slice(0, 1)), undefined);
});

test('names say the compression, the parts and the experts', () => {
  for (const [stem, name] of [
    ['Qwen3-8B-Q4_K_M', 'Q4_K_M'],
    ['model.i1-IQ3_XS', 'IQ3_XS'],
    ['Big-35B-A3B-UD-Q4_K_S', 'UD-Q4_K_S'],
    ['Big-7B', undefined],
    ['-Q4', 'Q4'],
    ['Q4', undefined],
  ] as const)
    assert.equal(compression(stem), name, stem);
  assert.deepEqual(partsOf('a-00002-of-00003.gguf'), [2, 3]);
  assert.equal(partsOf('a-2-of-3.gguf'), undefined);
  for (const [repo, experts] of [
    ['m/Big-35B-A3B-GGUF', true],
    ['m/Mix-8x7B-GGUF', true],
    ['m/Big-8B-GGUF', false],
    ['m/Alphabet-9B', false],
  ] as const)
    assert.equal(mixture(repo, {}), experts, repo);
  assert.ok(mixture('m/x', { gguf: { architecture: 'qwen3moe' } }));
});

test('a model that needs an account is not offered', () => {
  const found = [{ id: 'a/open', gated: false, downloads: 5 }, { id: 'a/closed', gated: 'auto' }, { id: 'a/form', gated: true }];
  assert.deepEqual(offers(found), [{ repo: 'a/open', downloads: 5, likes: 0 }]);
});

const network = (answer: unknown, asked: string[] = []): Network => ({
  get: async (url) => {
    asked.push(url);
    if (answer instanceof Error) throw answer;
    return Buffer.from(typeof answer === 'string' ? answer : JSON.stringify(answer));
  },
  head: async () => {
    // A file of one tensor: the table a mixture leaves on the disk.
    const name = 'per_layer_token_embd.weight';
    const head = Buffer.alloc(24);
    head.write('GGUF');
    head.writeUInt32LE(3, 4);
    head.writeBigUInt64LE(1n, 8);
    const length = Buffer.alloc(8);
    length.writeBigUInt64LE(BigInt(name.length));
    return Buffer.concat([head, length, Buffer.from(name)]);
  },
  log: () => {},
});

test('a search asks the site for what was typed, and a failure is the search error', async () => {
  const asked: string[] = [];
  await search('  big coder ', network([], asked));
  await search('', network([], asked));
  assert.equal(
    asked[0],
    `${SITE}/api/models?search=big+coder&filter=gguf&sort=downloads&direction=-1&limit=20&expand%5B%5D=downloads&expand%5B%5D=likes&expand%5B%5D=gated`,
  );
  assert.ok(asked[1]?.includes('pipeline_tag=text-generation&filter=gguf&sort=trendingScore'));
  assert.deepEqual(await search('a/b', network(new Error('offline'))), [{ repo: 'a/b', downloads: 0, likes: 0 }]);
  await assert.rejects(search('big', network(new Error('offline'))), { key: 'error.localModel.search' });
  await assert.rejects(search('big', network('<html>')), { key: 'error.localModel.search' });
});

test('the versions of a model leave out of memory the table that stays on the disk', async () => {
  const pc = { memory: 0, graphics: 14_000, cuda: false };
  const page = { siblings: [file('B-Q8_0-00001-of-00002.gguf', 10), file('B-Q8_0-00002-of-00002.gguf', 10), file('B-Q4_0.gguf', 12)] };
  const found = await versions('m/B', pc, network(page));
  assert.deepEqual(
    found.map((v) => [v.name, v.fit, v.best]),
    [
      ['Q8_0', 'good', true],
      ['Q4_0', 'tight', false],
    ],
  );
  await assert.rejects(versions('m/B', pc, network({ gated: 'auto' })), { key: 'error.localModel.gated' });
  await assert.rejects(versions('m/B', pc, network({ siblings: [] })), { key: 'error.localModel.noVersions' });
  await assert.rejects(versions('not a model', pc, network({})), { key: 'error.localModel.search' });
});
