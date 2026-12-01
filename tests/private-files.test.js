import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import Shot from '@hapi/shot'
import { buildDictionaries } from 'dictasset'
import { createFetchHandler } from 'dictasset/fetch'
import { createNodeHandler } from 'dictasset/node'

test('the private namespace follows router and filesystem aliases without changing public asset lookup', async t => {
  const root = await mkdtemp(join(tmpdir(), 'dictasset-private-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const name = 'App-12345678.js'
  const text = 'export const version = 1'
  await writeFile(join(root, name), text)
  await buildDictionaries({ outDir: root, minSize: 1 })

  const serve = await createFetchHandler({ root, publicBase: '/site/ui/' })
  const request = path => serve(new Request('https://example.org' + path))
  for (const mount of ['/site/ui/', '/Site/UI/', '/site//ui/', '/site/u%69/']) {
    for (const privateName of [
      'DICTASSET.JSON',
      '.DictAsset/file',
      name.toLowerCase() + '.GZ',
    ]) {
      const response = await request(mount + privateName)
      assert.equal(response?.status, 404)
    }

    assert.equal(await request(mount + 'public.txt'), undefined)
  }

  assert.equal(await (await request('/site/ui/' + name)).text(), text)
  assert.equal(await request('/Site/UI/' + name), undefined)
  assert.equal(await request('/site/ui/' + name.toLowerCase()), undefined)
  assert.equal(await request('/site/ui/public.gz'), undefined)
  assert.equal(await request('/site/ui/%2564ictasset.json'), undefined)
  assert.equal(await request('/other/malformed%'), undefined)
  assert.equal((await request('/site/ui/malformed%')).status, 400)

  const node = await createNodeHandler({ root, publicBase: '/site/ui/' })
  for (const part of ['.', '%2e']) {
    const response = await Shot.inject(
      (req, res) => {
        req.url = '/site/ui/' + part + '/public.txt'
        return node(req, res, () => res.end('public fallback'))
      },
      { url: '/' },
    )
    assert.equal(response.statusCode, 400)
  }
})
