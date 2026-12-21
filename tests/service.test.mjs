// 宿主服务自测：node --test tests/service.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { mkdtemp, mkdir, writeFile, readFile, readdir, rm, stat, copyFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { ViewAndSelectorService, API_PREFIX, MUTATION_HEADER, GROUP_FILE_NAME } from '../lib/service.js'

const hooks = (signal = new AbortController().signal) => ({ signal, progress() {} })

async function fixture() {
  const root = await mkdtemp(path.join(os.tmpdir(), 'photo-view-and-selector-node-'))
  const folder = path.join(root, 'source')
  await mkdir(folder)
  await writeFile(path.join(folder, 'B.JPG'), 'bbb')
  await writeFile(path.join(folder, 'a.png'), 'aaa')
  await writeFile(path.join(folder, 'c.txt'), 'not an image')
  await mkdir(path.join(folder, 'd.jpg')) // 目录即使后缀像图片也不算
  return { root, folder }
}

test('listFolder filters, sorts and counts supported images', async () => {
  const { root, folder } = await fixture()
  try {
    const service = new ViewAndSelectorService()
    const listing = await service.listFolder(folder)
    assert.equal(listing.total, 2)
    assert.deepEqual(listing.images.map((item) => item.name), ['a.png', 'B.JPG'])
    assert.deepEqual(listing.counts, { common: 2, raw: 0 })
    assert.ok(listing.images.every((item) => item.version && item.size > 0))
    await assert.rejects(() => service.listFolder(path.join(root, 'missing')), /无法访问文件夹/)
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('matchNames mirrors legacy full-name-first, contains fallback, comma splitting and one match per token', async () => {
  const { root, folder } = await fixture()
  try {
    await writeFile(path.join(folder, 'mycat.png'), 'x')
    await writeFile(path.join(folder, 'bigcat.jpg'), 'x')
    await writeFile(path.join(folder, 'x.jpg'), 'x')
    await writeFile(path.join(folder, 'dup1.jpg'), 'x')
    await writeFile(path.join(folder, 'dup2.jpg'), 'x')
    const service = new ViewAndSelectorService()
    const result = await service.matchNames(folder, 'mycat.png, cat，dup,dup,missing,x')
    assert.deepEqual(result.tokens, ['mycat.png', 'cat', 'dup', 'dup', 'missing', 'x'])
    assert.deepEqual(result.matched, ['mycat.png', 'bigcat.jpg', 'dup1.jpg', 'dup2.jpg', 'x.jpg'])
    assert.deepEqual(result.unmatched, ['missing'])
    const empty = await service.matchNames(folder, ' , ，')
    assert.deepEqual(empty.matched, [])
    assert.deepEqual(empty.tokens, [])
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('copy to new filter folders allocates the smallest free number and keeps source intact', async () => {
  const { root, folder } = await fixture()
  try {
    const service = new ViewAndSelectorService()
    const first = await service.runTransfer({ folder, files: ['a.png', 'B.JPG'], operation: 'copy', newFolder: true }, hooks())
    assert.equal(first.targetDir, path.join(folder, '筛选_01'))
    assert.equal(first.succeeded, 2)
    assert.deepEqual(first.skipped, [])
    assert.equal(await readFile(path.join(first.targetDir, 'a.png'), 'utf8'), 'aaa')
    assert.equal(await readFile(path.join(folder, 'a.png'), 'utf8'), 'aaa')

    await mkdir(path.join(folder, '筛选_02'))
    const third = await service.runTransfer({ folder, files: ['a.png'], operation: 'copy', newFolder: true }, hooks())
    assert.equal(third.targetDir, path.join(folder, '筛选_03'))
    const still = await service.runTransfer({ folder, files: ['a.png'], operation: 'copy', newFolder: false, destination: third.targetDir }, hooks())
    assert.equal(still.succeeded, 0)
    assert.deepEqual(still.skipped, ['a.png'])
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('copy to destination never overwrites existing files and move removes source', async () => {
  const { root, folder } = await fixture()
  try {
    const service = new ViewAndSelectorService()
    const dest = path.join(root, 'dest')
    await mkdir(dest)
    await writeFile(path.join(dest, 'a.png'), 'existing-target')
    const copied = await service.runTransfer({ folder, files: ['a.png', 'B.JPG'], operation: 'copy', newFolder: false, destination: dest }, hooks())
    assert.equal(copied.succeeded, 1)
    assert.deepEqual(copied.skipped, ['a.png'])
    assert.deepEqual(copied.failed, [])
    assert.equal(await readFile(path.join(dest, 'a.png'), 'utf8'), 'existing-target')
    assert.equal(await readFile(path.join(dest, 'B.JPG'), 'utf8'), 'bbb')

    const dest2 = path.join(root, 'dest2')
    const moved = await service.runTransfer({ folder, files: ['a.png'], operation: 'move', newFolder: false, destination: dest2 }, hooks())
    assert.equal(moved.succeeded, 1)
    assert.equal(await readFile(path.join(dest2, 'a.png'), 'utf8'), 'aaa')
    await assert.rejects(() => stat(path.join(folder, 'a.png')), { code: 'ENOENT' })

    await assert.rejects(
      () => service.runTransfer({ folder, files: ['B.JPG'], operation: 'move', newFolder: false, destination: folder }, hooks()),
      /不能与当前文件夹相同/,
    )
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('path and selection validation reject traversal, missing files and unsupported extensions', async () => {
  const { root, folder } = await fixture()
  try {
    const service = new ViewAndSelectorService()
    await assert.rejects(() => service.validateFiles(folder, ['../B.JPG']), /文件名无效/)
    await assert.rejects(() => service.validateFiles(folder, ['c.txt']), /不支持的图片格式/)
    await assert.rejects(() => service.validateFiles(folder, ['missing.jpg']), /不存在/)
    await assert.rejects(() => service.validateFiles(folder, []), /没有选中/)
    await assert.rejects(() => service.runRecycle({ folder, files: ['B.JPG'], confirm: false }, hooks()), /明确确认/)
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('background jobs run and expose progress/result', async () => {
  const { root, folder } = await fixture()
  try {
    const service = new ViewAndSelectorService()
    const job = service.startTransferJob({ folder, files: ['a.png', 'B.JPG'], operation: 'copy', newFolder: true })
    assert.equal(service.getJob(job.id).status, 'running')
    const done = await service.waitForJob(job.id)
    assert.equal(done.status, 'done')
    assert.equal(done.progress, 2)
    assert.equal(done.total, 2)
    assert.equal(done.result.succeeded, 2)
    assert.ok(await readFile(path.join(folder, '筛选_01', 'a.png'), 'utf8'))
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('server enforces one running job at a time and releases the lock after settlement', async () => {
  const { root, folder } = await fixture()
  try {
    const service = new ViewAndSelectorService()
    const first = service.startTransferJob({ folder, files: ['a.png'], operation: 'copy', newFolder: true })
    assert.throws(
      () => service.startTransferJob({ folder, files: ['B.JPG'], operation: 'copy', newFolder: true }),
      /已有任务正在进行/,
    )
    await service.waitForJob(first.id)
    const second = service.startTransferJob({ folder, files: ['B.JPG'], operation: 'copy', newFolder: true })
    const done = await service.waitForJob(second.id)
    assert.equal(done.status, 'done')
    assert.equal(done.result.succeeded, 1)
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('cancel waits for the runner to settle and keeps its partial result', async () => {
  const service = new ViewAndSelectorService()
  const job = service.createJob({
    type: 'transfer', title: 'partial', total: 2,
    async runner({ progress, signal }) {
      progress(1, 2)
      await new Promise((resolve) => setTimeout(resolve, 60))
      return {
        kind: 'transfer', operation: 'move', targetDir: 'partial-target',
        total: 2, succeeded: signal.aborted ? 1 : 2, skipped: [], failed: [],
        ...(signal.aborted ? { cancelled: true } : {}),
      }
    },
  })
  const requested = service.cancelJob(job.id)
  assert.equal(requested.status, 'running')
  assert.equal(requested.cancelling, true)
  const finished = await service.waitForJob(job.id)
  assert.equal(finished.status, 'cancelled')
  assert.equal(finished.cancelling, false)
  assert.equal(finished.result.succeeded, 1)
  assert.equal(finished.result.cancelled, true)
  // 取消结算后锁释放，可以继续发起新任务。
  const next = service.createJob({ type: 'test', title: 'next', total: 1, async runner() { return { total: 1, succeeded: 1 } } })
  assert.equal((await service.waitForJob(next.id)).status, 'done')
})

test('HTTP API enforces same-origin mutation guard and serves jobs', async () => {
  const { root, folder } = await fixture()
  const service = new ViewAndSelectorService()
  const server = http.createServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname
    void service.handleApi(req, res, pathname)
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = server.address().port
  const base = `http://127.0.0.1:${port}${API_PREFIX}`
  try {
    const noHeader = await fetch(`${base}/list`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ folder }),
    })
    assert.equal(noHeader.status, 403)
    const headers = { 'content-type': 'application/json', [MUTATION_HEADER]: '1' }
    const listed = await fetch(`${base}/list`, { method: 'POST', headers, body: JSON.stringify({ folder }) }).then((r) => r.json())
    assert.equal(listed.ok, true)
    assert.equal(listed.total, 2)

    const status = await fetch(`${base}/status`).then((r) => r.json())
    assert.equal(status.ok, true)
    assert.equal(status.python.ok, true)
    assert.ok(status.python.pillow)

    // 缩略图接口对真图片可用（用项目自带 icon 作只读源）。
    const icon = path.resolve('icon.jpg')
    const iconFolder = path.dirname(icon)
    const thumbUrl = `${base}/thumb?folder=${encodeURIComponent(iconFolder)}&name=${encodeURIComponent('icon.jpg')}&edge=128`
    const thumb = await fetch(thumbUrl)
    assert.equal(thumb.status, 200)
    assert.equal(thumb.headers.get('content-type'), 'image/jpeg')
    assert.ok((await thumb.arrayBuffer()).byteLength > 1000)

    const jobResponse = await fetch(`${base}/job`, {
      method: 'POST', headers,
      body: JSON.stringify({ action: 'transfer', folder, files: ['a.png'], operation: 'copy', newFolder: true }),
    }).then((r) => r.json())
    assert.equal(jobResponse.ok, true)
    let job = jobResponse.job
    for (let attempt = 0; attempt < 100 && job.status === 'running'; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 30))
      job = await fetch(`${base}/job?id=${encodeURIComponent(job.id)}`).then((r) => r.json()).then((body) => body.job)
    }
    assert.equal(job.status, 'done')
    assert.equal(job.result.succeeded, 1)
  } finally {
    await new Promise((resolve) => server.close(resolve))
    await rm(root, { recursive: true, force: true })
  }
})

test('grouping job hashes real images in Python and returns groups plus per-file failures', async () => {
  const { root, folder } = await fixture()
  try {
    const icon = path.resolve('icon.jpg')
    await copyFile(icon, path.join(folder, 'icon.jpg'))
    await copyFile(icon, path.join(folder, 'icon-copy.jpg'))
    const service = new ViewAndSelectorService()
    const job = service.startGroupingJob({ folder, total: 4 })
    const finished = await service.waitForJob(job.id)
    assert.equal(finished.status, 'done')
    assert.equal(finished.result.kind, 'grouping')
    assert.equal(finished.result.total, 4)
    assert.equal(finished.result.count, finished.result.groups.length)
    const flattened = finished.result.groups.flat()
    assert.equal(flattened.length, 4)
    const groupOf = (name) => finished.result.groups.findIndex((group) => group.includes(name))
    assert.equal(groupOf('icon.jpg'), groupOf('icon-copy.jpg'))
    assert.notEqual(groupOf('icon.jpg'), groupOf('a.png'))
    assert.deepEqual(finished.result.failed.map((item) => item.name).sort(), ['B.JPG', 'a.png'])
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('grouping file persists, reads with the folder, and regrouping can be limited to ungrouped files', async () => {
  const { root, folder } = await fixture()
  try {
    const icon = path.resolve('icon.jpg')
    await copyFile(icon, path.join(folder, 'icon.jpg'))
    await copyFile(icon, path.join(folder, 'icon-copy.jpg'))
    await copyFile(icon, path.join(folder, 'icon-new.jpg'))
    const service = new ViewAndSelectorService()
    const first = await service.listFolder(folder)
    assert.equal(first.grouping.exists, false)

    const saved = await service.saveGrouping(folder, [['icon.jpg', 'icon-copy.jpg'], ['missing.jpg']])
    assert.equal(saved.exists, true)
    assert.deepEqual(saved.groups, [['icon.jpg', 'icon-copy.jpg']])
    const file = JSON.parse(await readFile(path.join(folder, GROUP_FILE_NAME), 'utf8'))
    assert.equal(file.version, 1)
    assert.deepEqual(file.groups, [['icon.jpg', 'icon-copy.jpg']])
    assert.ok(file.updatedAt)

    const second = await service.listFolder(folder)
    assert.equal(second.grouping.exists, true)
    assert.deepEqual(second.grouping.groups, [['icon.jpg', 'icon-copy.jpg']])
    const listedNames = new Set(second.images.map((item) => item.name))
    const groupedNames = new Set(second.grouping.groups.flat())
    assert.deepEqual([...listedNames].filter((name) => !groupedNames.has(name)).sort(), ['B.JPG', 'a.png', 'icon-new.jpg'])

    const job = service.startGroupingJob({ folder, files: ['icon-new.jpg'], total: 1 })
    const finished = await service.waitForJob(job.id)
    assert.equal(finished.status, 'done')
    assert.equal(finished.result.total, 1)
    assert.deepEqual(finished.result.groups, [['icon-new.jpg']])
    await service.saveGrouping(folder, [['icon.jpg', 'icon-copy.jpg'], ['icon-new.jpg']])
    const third = await service.listFolder(folder)
    assert.deepEqual(third.grouping.groups, [['icon.jpg', 'icon-copy.jpg'], ['icon-new.jpg']])
  } finally { await rm(root, { recursive: true, force: true }) }
})
