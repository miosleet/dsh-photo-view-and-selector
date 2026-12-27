// 宿主服务自测：node --test tests/service.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { mkdtemp, mkdir, writeFile, readFile, readdir, rm, stat, copyFile, utimes } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import {
  ViewAndSelectorService, API_PREFIX, MUTATION_HEADER, GROUP_FILE_NAME, LEGACY_GROUP_FILE_NAME, AI_SELECTION_KEY,
  FACE_GROUPING_KEY, buildAiSelectionPlan, parseAiRanking, parseFaceGroupingParams,
  normalizeImageSortMode, normalizeImageFormatFilters,
} from '../lib/service.js'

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

test('listFolder filters RAW/JPG/PNG/other groups and sorts by modified time or size', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'photo-view-and-selector-sort-'))
  const folder = path.join(root, 'source')
  await mkdir(folder)
  const base = 1_700_000_000_000
  const rows = [
    ['z.jpg', 6, 5], ['a.JPEG', 2, 3], ['m.png', 5, 1],
    ['b.arw', 8, 4], ['c.tiff', 1, 2], ['d.webp', 7, 6],
  ]
  try {
    for (const [name, size, seconds] of rows) {
      const file = path.join(folder, name)
      await writeFile(file, 'x'.repeat(size))
      const time = new Date(base + seconds * 1000)
      await utimes(file, time, time)
    }
    const service = new ViewAndSelectorService()
    const all = await service.listFolder(folder)
    assert.deepEqual(all.images.map((item) => item.name), ['a.JPEG', 'b.arw', 'c.tiff', 'd.webp', 'm.png', 'z.jpg'])
    assert.deepEqual(all.counts, { common: 5, raw: 1 })
    assert.equal(all.sort, 'name')
    assert.deepEqual(all.formats, ['raw', 'jpg', 'png', 'other'])

    const raw = await service.listFolder(folder, { formats: ['raw'] })
    assert.deepEqual(raw.images.map((item) => item.name), ['b.arw'])
    assert.deepEqual(raw.counts, { common: 0, raw: 1 })
    assert.deepEqual((await service.listFolder(folder, { formats: ['jpg'] })).images.map((item) => item.name), ['a.JPEG', 'z.jpg'])
    assert.deepEqual((await service.listFolder(folder, { formats: ['png'] })).images.map((item) => item.name), ['m.png'])
    assert.deepEqual((await service.listFolder(folder, { formats: ['other'] })).images.map((item) => item.name), ['c.tiff', 'd.webp'])
    const fromObject = await service.listFolder(folder, { formats: { raw: false, jpg: false, png: false, other: true } })
    assert.deepEqual(fromObject.images.map((item) => item.name), ['c.tiff', 'd.webp'])

    const byMtime = await service.listFolder(folder, { sort: 'mtime' })
    assert.deepEqual(byMtime.images.map((item) => item.name), ['m.png', 'c.tiff', 'a.JPEG', 'b.arw', 'z.jpg', 'd.webp'])
    const bySize = await service.listFolder(folder, { sort: 'size' })
    assert.deepEqual(bySize.images.map((item) => item.name), ['c.tiff', 'a.JPEG', 'm.png', 'z.jpg', 'd.webp', 'b.arw'])
    assert.equal((await service.listFolder(folder, { sort: 'unknown' })).sort, 'name')
    assert.equal(normalizeImageSortMode('size'), 'size')
    assert.deepEqual([...normalizeImageFormatFilters(['png', 'raw', 'bogus'])], ['raw', 'png'])
    await assert.rejects(() => service.listFolder(folder, { formats: [] }), /至少选择一种图片格式/)
    await assert.rejects(() => service.listFolder(folder, { formats: { raw: false, jpg: false, png: false, other: false } }), /至少选择一种图片格式/)
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('EXIF sorting uses capture timestamps and falls back to modified time when metadata cannot be read', async () => {
  const { root, folder } = await fixture()
  const base = 1_700_000_000_000
  try {
    const a = path.join(folder, 'a.png')
    const b = path.join(folder, 'B.JPG')
    await utimes(a, new Date(base), new Date(base))
    await utimes(b, new Date(base + 5000), new Date(base + 5000))
    const service = new ViewAndSelectorService()
    service.python = async (command, args) => {
      assert.equal(command, 'capture_times')
      assert.deepEqual(args.items.map((item) => item.name).sort(), ['B.JPG', 'a.png'])
      return { items: [
        { name: 'a.png', timeMs: base + 9000, source: 'exif-original' },
        { name: 'B.JPG', timeMs: base + 1000, source: 'exif-original' },
      ] }
    }
    const byExif = await service.listFolder(folder, { sort: 'exif' })
    assert.equal(byExif.sort, 'exif')
    assert.deepEqual(byExif.images.map((item) => item.name), ['B.JPG', 'a.png'])

    service.python = async () => ({ items: [
      { name: 'a.png', timeMs: base + 1000, source: 'exif-original' },
      { name: 'B.JPG', timeMs: null, source: null },
    ] })
    const partial = await service.listFolder(folder, { sort: 'exif' })
    assert.deepEqual(partial.images.map((item) => item.name), ['a.png', 'B.JPG'], 'a missing numeric capture time falls back instead of sorting as epoch zero')

    service.python = async () => { throw new Error('metadata unavailable') }
    const fallback = await service.listFolder(folder, { sort: 'exif' })
    assert.deepEqual(fallback.images.map((item) => item.name), ['a.png', 'B.JPG'], 'missing EXIF metadata falls back to mtime')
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
    assert.equal(first.targetDir, path.join(folder, 'source_筛选_01'))
    assert.equal(first.succeeded, 2)
    assert.deepEqual(first.skipped, [])
    assert.equal(await readFile(path.join(first.targetDir, 'a.png'), 'utf8'), 'aaa')
    assert.equal(await readFile(path.join(folder, 'a.png'), 'utf8'), 'aaa')

    await mkdir(path.join(folder, 'source_筛选_02'))
    const third = await service.runTransfer({ folder, files: ['a.png'], operation: 'copy', newFolder: true }, hooks())
    assert.equal(third.targetDir, path.join(folder, 'source_筛选_03'))
    const still = await service.runTransfer({ folder, files: ['a.png'], operation: 'copy', newFolder: false, destination: third.targetDir }, hooks())
    assert.equal(still.succeeded, 0)
    assert.deepEqual(still.skipped, ['a.png'])
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('new filter folders are prefixed with the current folder name for both copy and move', async () => {
  const { root } = await fixture()
  try {
    const namedFolder = path.join(root, '张三')
    await mkdir(namedFolder)
    await mkdir(path.join(namedFolder, '筛选_01'))
    await writeFile(path.join(namedFolder, 'a.png'), 'aaa')
    await writeFile(path.join(namedFolder, 'b.png'), 'bbb')
    const service = new ViewAndSelectorService()
    assert.equal(path.basename(await service.suggestFilterFolder(namedFolder)), '张三_筛选_01')

    const copied = await service.runTransfer({ folder: namedFolder, files: ['a.png'], operation: 'copy', newFolder: true }, hooks())
    assert.equal(path.basename(copied.targetDir), '张三_筛选_01')
    assert.equal(await readFile(path.join(namedFolder, '张三_筛选_01', 'a.png'), 'utf8'), 'aaa')
    assert.equal(await readFile(path.join(namedFolder, 'a.png'), 'utf8'), 'aaa')

    const moved = await service.runTransfer({ folder: namedFolder, files: ['b.png'], operation: 'move', newFolder: true }, hooks())
    assert.equal(path.basename(moved.targetDir), '张三_筛选_02')
    assert.equal(await readFile(path.join(namedFolder, '张三_筛选_02', 'b.png'), 'utf8'), 'bbb')
    await assert.rejects(() => stat(path.join(namedFolder, 'b.png')), { code: 'ENOENT' })
    assert.equal(path.basename(await service.suggestFilterFolder(namedFolder)), '张三_筛选_03')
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
    assert.ok(await readFile(path.join(folder, 'source_筛选_01', 'a.png'), 'utf8'))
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
    const filtered = await fetch(`${base}/list`, {
      method: 'POST', headers, body: JSON.stringify({ folder, sort: 'size', formats: ['png'] }),
    }).then((r) => r.json())
    assert.equal(filtered.ok, true)
    assert.equal(filtered.total, 1)
    assert.deepEqual(filtered.images.map((item) => item.name), ['a.png'])
    assert.equal(filtered.sort, 'size')
    assert.deepEqual(filtered.formats, ['png'])

    const status = await fetch(`${base}/status`).then((r) => r.json())
    assert.equal(status.ok, true)
    assert.equal(status.python.ok, true)
    assert.ok(status.python.pillow)
    const faceStatus = await fetch(`${base}/face-status`).then((r) => r.json())
    assert.equal(faceStatus.ok, true)
    assert.equal(typeof faceStatus.face.available, 'boolean')
    assert.ok(Array.isArray(faceStatus.face.missingDependencies))
    assert.ok(Array.isArray(faceStatus.face.missingModels))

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
    assert.equal(GROUP_FILE_NAME, 'dsh-photo-view-and-selector-output.json')
    const icon = path.resolve('icon.jpg')
    await copyFile(icon, path.join(folder, 'icon.jpg'))
    await copyFile(icon, path.join(folder, 'icon-copy.jpg'))
    const service = new ViewAndSelectorService()
    const parameters = { dThreshold: 4, aThreshold: 6, aspectTolerance: 0.02, correlationThreshold: 0.92 }
    const job = service.startGroupingJob({ folder, total: 4, ...parameters })
    const finished = await service.waitForJob(job.id)
    assert.equal(finished.status, 'done')
    assert.equal(finished.result.kind, 'grouping')
    assert.equal(finished.result.total, 4)
    assert.equal(finished.result.count, finished.result.groups.length)
    for (const [key, value] of Object.entries(parameters)) assert.equal(finished.result[key], value)
    const flattened = finished.result.groups.flat()
    assert.equal(flattened.length, 4)
    const groupOf = (name) => finished.result.groups.findIndex((group) => group.includes(name))
    assert.equal(groupOf('icon.jpg'), groupOf('icon-copy.jpg'))
    assert.notEqual(groupOf('icon.jpg'), groupOf('a.png'))
    assert.deepEqual(finished.result.failed.map((item) => item.name).sort(), ['B.JPG', 'a.png'])
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('grouping validates tier parameters before creating a job', () => {
  const service = new ViewAndSelectorService()
  for (const [parameters, message] of [
    [{ dThreshold: 65 }, /dHash 阈值/],
    [{ aThreshold: -1 }, /aHash 阈值/],
    [{ aspectTolerance: 1.1 }, /宽高比容差/],
    [{ correlationThreshold: Number.NaN }, /相关系数下限/],
  ]) {
    assert.throws(() => service.startGroupingJob({ folder: 'X:/unused', total: 1, ...parameters }), message)
  }
})

test('face grouping validates ArcFace, body ReID, and continuity parameters', () => {
  const defaults = parseFaceGroupingParams({})
  assert.deepEqual(defaults, {
    faceThreshold: 0.45, faceDetScore: 0.55, minFaceSize: 32, bodyEnabled: true,
    bodyReidThreshold: 0.65, bodyDetScore: 0.45, continuityEnabled: true,
    continuityMaxGap: 5, continuityThreshold: 0.50,
  })
  assert.deepEqual(parseFaceGroupingParams({ faceThreshold: 0.51, minFaceSize: 48, bodyEnabled: false }), {
    ...defaults, faceThreshold: 0.51, minFaceSize: 48, bodyEnabled: false,
  })
  for (const [parameters, message] of [
    [{ faceThreshold: 1.1 }, /ArcFace 人脸匹配阈值/],
    [{ faceDetScore: -0.1 }, /ArcFace 人脸检测最低置信度/],
    [{ minFaceSize: 4 }, /最小人脸尺寸/],
    [{ bodyReidThreshold: Number.NaN }, /人体 ReID 匹配阈值/],
    [{ bodyDetScore: 2 }, /人体检测最低置信度/],
    [{ continuityMaxGap: 0 }, /连续拍摄最大间隔/],
    [{ continuityThreshold: 1.5 }, /连续补全人体外观阈值/],
  ]) assert.throws(() => parseFaceGroupingParams(parameters), message)
})

test('FaceGroups persists alongside similar groups and AiSelectPhoto, and is sanitized on read', async () => {
  const { root, folder } = await fixture()
  try {
    const service = new ViewAndSelectorService()
    const params = parseFaceGroupingParams({})
    await service.saveGrouping(folder, [['a.png']])
    await service.saveAiSelection(folder, ['a.png'])
    const saved = await service.saveFaceGroups(folder, {
      version: 1, generatedAt: '2026-12-27T10:00:00.000Z', params, stats: { peopleCount: 2, provisionalCount: 1 },
      groups: [
        {
          id: 'person-01', name: '人物 01', provisional: false, photos: ['a.png', 'missing.jpg', 'a.png'],
          evidence: { 'a.png': { methods: ['face', 'body', 'bogus'], score: 0.91 }, 'missing.jpg': { methods: ['face'], score: 0.9 } },
          cover: { name: 'missing.jpg', kind: 'face' }, faceObservations: 1, bodyObservations: 1,
        },
        {
          id: 'person-02', name: '人物 02', provisional: true, photos: ['B.JPG'],
          evidence: { 'B.JPG': { methods: ['body'], score: 0.7 } }, cover: { name: 'B.JPG', kind: 'body' },
        },
      ],
      continuity: [{ photo: 'B.JPG' }], failed: [{ name: 'bad.jpg', error: 'x' }],
    })
    assert.equal(saved.FaceGroups.groups.length, 2)
    const file = JSON.parse(await readFile(path.join(folder, GROUP_FILE_NAME), 'utf8'))
    assert.equal(file.version, 3)
    assert.equal(file[AI_SELECTION_KEY][0], 'a.png')
    assert.deepEqual(file.groups, [['a.png']])
    assert.deepEqual(file[FACE_GROUPING_KEY].groups[0].photos, ['a.png'], 'missing and duplicate names are removed on write')
    assert.deepEqual(file[FACE_GROUPING_KEY].groups[0].evidence, { 'a.png': { methods: ['face', 'body'], score: 0.91 } })
    assert.deepEqual(file[FACE_GROUPING_KEY].groups[0].cover, { name: 'a.png', kind: 'face' })

    const listed = await service.listFolder(folder)
    const stored = listed.grouping.FaceGroups
    assert.deepEqual(stored.groups[0].photos, ['a.png'])
    assert.deepEqual(stored.groups[0].evidence, { 'a.png': { methods: ['face', 'body'], score: 0.91 } })
    assert.deepEqual(stored.groups[0].cover, { name: 'a.png', kind: 'face' })
    assert.equal(stored.groups[1].provisional, true)
    assert.deepEqual(stored.continuity, [{ photo: 'B.JPG' }])

    await service.saveGrouping(folder, [['a.png', 'B.JPG']])
    let after = await service.listFolder(folder)
    assert.deepEqual(after.grouping.FaceGroups.groups.map((group) => group.photos), [['a.png'], ['B.JPG']])
    assert.deepEqual(after.grouping.AiSelectPhoto, ['a.png'])
    await service.saveAiSelection(folder, ['B.JPG'])
    after = await service.listFolder(folder)
    assert.equal(after.grouping.FaceGroups.groups.length, 2)
    assert.deepEqual(after.grouping.groups, [['a.png', 'B.JPG']])
    assert.deepEqual(after.grouping.AiSelectPhoto, ['B.JPG'])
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
    assert.equal(file.version, 3)
    assert.deepEqual(file.groups, [['icon.jpg', 'icon-copy.jpg']])
    assert.deepEqual(file[AI_SELECTION_KEY], [])
    assert.equal(file.FaceGroups, null)
    assert.ok(file.updatedAt)

    const second = await service.listFolder(folder)
    assert.equal(second.grouping.exists, true)
    assert.deepEqual(second.grouping.groups, [['icon.jpg', 'icon-copy.jpg']])
    assert.deepEqual(second.grouping.AiSelectPhoto, [])
    const listedNames = new Set(second.images.map((item) => item.name))
    const groupedNames = new Set(second.grouping.groups.flat())
    assert.deepEqual([...listedNames].filter((name) => !groupedNames.has(name)).sort(), ['B.JPG', 'a.png', 'icon-new.jpg'])

    const job = service.startGroupingJob({ folder, files: ['icon-new.jpg'], total: 1 })
    const finished = await service.waitForJob(job.id)
    assert.equal(finished.status, 'done')
    assert.equal(finished.result.total, 1)
    assert.deepEqual(finished.result.groups, [['icon-new.jpg']])
    assert.deepEqual({
      dThreshold: finished.result.dThreshold, aThreshold: finished.result.aThreshold,
      aspectTolerance: finished.result.aspectTolerance, correlationThreshold: finished.result.correlationThreshold,
    }, { dThreshold: 25, aThreshold: 30, aspectTolerance: 0.10, correlationThreshold: 0.50 })
    await service.saveGrouping(folder, [['icon.jpg', 'icon-copy.jpg'], ['icon-new.jpg']])
    const third = await service.listFolder(folder)
    assert.deepEqual(third.grouping.groups, [['icon.jpg', 'icon-copy.jpg'], ['icon-new.jpg']])
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('output JSON migrates the legacy filename and preserves groups and AiSelectPhoto together', async () => {
  const { root, folder } = await fixture()
  try {
    const icon = path.resolve('icon.jpg')
    for (const name of ['one.jpg', 'two.jpg']) await copyFile(icon, path.join(folder, name))
    const service = new ViewAndSelectorService()
    await writeFile(path.join(folder, LEGACY_GROUP_FILE_NAME), JSON.stringify({
      version: 1, updatedAt: '2026-12-21T00:00:00.000Z', groups: [['one.jpg']],
    }), 'utf8')

    const listed = await service.listFolder(folder)
    assert.equal(listed.grouping.exists, true)
    assert.deepEqual(listed.grouping.groups, [['one.jpg']])
    assert.deepEqual(listed.grouping.AiSelectPhoto, [])
    const names = await readdir(folder)
    assert.ok(names.includes(GROUP_FILE_NAME), 'the output file must use the new name')
    assert.ok(!names.includes(LEGACY_GROUP_FILE_NAME), 'the legacy file is renamed, not duplicated')

    const savedAi = await service.saveAiSelection(folder, ['two.jpg', 'missing.jpg', 'one.jpg', 'two.jpg', 'bad/name.jpg'])
    assert.deepEqual(savedAi.groups, [['one.jpg']])
    assert.deepEqual(savedAi.AiSelectPhoto, ['two.jpg', 'one.jpg'])
    let file = JSON.parse(await readFile(path.join(folder, GROUP_FILE_NAME), 'utf8'))
    assert.equal(file.version, 3)
    assert.deepEqual(file.groups, [['one.jpg']])
    assert.deepEqual(file.AiSelectPhoto, ['two.jpg', 'one.jpg'])
    assert.equal(file.FaceGroups, null)

    await service.saveGrouping(folder, [['one.jpg', 'two.jpg']])
    file = JSON.parse(await readFile(path.join(folder, GROUP_FILE_NAME), 'utf8'))
    assert.deepEqual(file.groups, [['one.jpg', 'two.jpg']])
    assert.deepEqual(file.AiSelectPhoto, ['two.jpg', 'one.jpg'], 'saving groups must not erase the automatic selection')
    const read = await service.readGrouping(folder, new Set(['two.jpg']))
    assert.deepEqual(read.groups, [['two.jpg']])
    assert.deepEqual(read.AiSelectPhoto, ['two.jpg'], 'names no longer present in the folder are ignored')
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('AI selection plans group-bounded batches, splits oversized groups in place, and keeps JPG/PNG representatives', () => {
  const names = [
    ...Array.from({ length: 40 }, (_, i) => `g1_${String(i).padStart(2, '0')}.jpg`),
    ...Array.from({ length: 20 }, (_, i) => `g2_${String(i).padStart(2, '0')}.jpg`),
  ]
  const grouped = buildAiSelectionPlan(names, [names.slice(0, 40), names.slice(40)], { batchSize: 50 })
  assert.deepEqual(grouped.batches.map((batch) => batch.names.length), [40, 20])
  assert.deepEqual(grouped.batches[0].names, names.slice(0, 40))
  assert.deepEqual(grouped.batches[1].names, names.slice(40))
  assert.equal(grouped.defaultPickCount, 2)

  const splitNames = [...names.slice(0, 6), ...names.slice(40, 43)]
  const split = buildAiSelectionPlan(splitNames, [splitNames.slice(0, 6), splitNames.slice(6)], { batchSize: 4 })
  assert.deepEqual(split.batches.map((batch) => batch.names.length), [4, 2, 3])
  assert.ok(split.batches[1].names.every((name) => name.startsWith('g1_')))
  assert.ok(split.batches[2].names.every((name) => name.startsWith('g2_')))
  assert.notEqual(split.batches[1].groupIndex, split.batches[2].groupIndex)

  const ungrouped = buildAiSelectionPlan(Array.from({ length: 12 }, (_, i) => `u_${i}.jpg`), [], { batchSize: 5 })
  assert.deepEqual(ungrouped.batches.map((batch) => batch.names.length), [5, 5, 2])
  assert.equal(ungrouped.defaultPickCount, 10)
  const small = buildAiSelectionPlan(['a.png', 'b.png'], [], {})
  assert.equal(small.defaultPickCount, 2)

  const same = ['DSC07829.ARW', 'DSC07829.jpg', 'DSC07830.JPG', 'DSC07831.png', 'DSC07831.ARW', 'other.NEF']
  const deduped = buildAiSelectionPlan(same, [['DSC07829.ARW', 'DSC07829.jpg'], ['DSC07830.JPG'], ['DSC07831.png', 'DSC07831.ARW'], ['other.NEF']], {})
  assert.deepEqual(deduped.names, ['DSC07829.jpg', 'DSC07830.JPG', 'DSC07831.png', 'other.NEF'])
  assert.deepEqual(deduped.groups, [['DSC07829.jpg'], ['DSC07830.JPG'], ['DSC07831.png'], ['other.NEF']])
  assert.equal(deduped.defaultPickCount, 4)
  const included = buildAiSelectionPlan(same, [['DSC07829.ARW', 'DSC07829.jpg']], { includeSameName: true })
  assert.deepEqual(included.names, same)
  assert.equal(included.total, same.length)
})

test('AI selection scopes candidates to selected images and defaults pick count to selected groups', () => {
  const groups = Array.from({ length: 13 }, (_, groupIndex) => [
    `g${String(groupIndex + 1).padStart(2, '0')}_a.jpg`,
    `g${String(groupIndex + 1).padStart(2, '0')}_b.jpg`,
  ])
  const images = groups.flat()
  const selectedNames = groups.slice(0, 10).flat()
  const selected = buildAiSelectionPlan(images, groups, { batchSize: 6, selectedNames })
  assert.equal(selected.selectedOnly, true)
  assert.equal(selected.inputCount, 20)
  assert.equal(selected.total, 20)
  assert.equal(selected.groupsCount, 10, 'only the 10 selected groups are represented')
  assert.equal(selected.defaultPickCount, 10, 'default pick count follows selected groups, not all 13 groups')
  assert.deepEqual(selected.names, selectedNames)
  assert.ok(selected.batches.every((batch) => batch.names.every((name) => selectedNames.includes(name))))
  assert.equal(selected.batches.flatMap((batch) => batch.names).length, selectedNames.length)

  const oneGroup = buildAiSelectionPlan(images, groups, { selectedNames: [groups[3][1]] })
  assert.equal(oneGroup.groupsCount, 1)
  assert.equal(oneGroup.defaultPickCount, 1)
  assert.deepEqual(oneGroup.names, [groups[3][1]])

  const allImages = buildAiSelectionPlan(images, groups, { batchSize: 6, selectedNames: [] })
  assert.equal(allImages.selectedOnly, false)
  assert.equal(allImages.total, 26)
  assert.equal(allImages.groupsCount, 13)
  assert.equal(allImages.defaultPickCount, 13)

  const same = ['shot.ARW', 'shot.jpg', 'other.jpg']
  const selectedRaw = buildAiSelectionPlan(same, [['shot.ARW', 'shot.jpg'], ['other.jpg']], { selectedNames: ['shot.ARW'] })
  assert.deepEqual(selectedRaw.names, ['shot.ARW'], 'the unselected JPG must not join the upload')
  assert.equal(selectedRaw.defaultPickCount, 1)
})

test('AI ranking parser accepts fenced JSON and falls back to filename order when needed', () => {
  const names = ['a.jpg', 'b.jpg', 'c.jpg']
  const parsed = parseAiRanking('```json\n{"ranking":[{"name":"b.jpg","score":"91"},{"name":"a.jpg","score":80},{"name":"missing.jpg","score":100}]}\n```', names, 3)
  assert.deepEqual(parsed, [{ name: 'b.jpg', score: 91 }, { name: 'a.jpg', score: 80 }])
  const fallback = parseAiRanking('Best to worst: c.jpg then a.jpg then b.jpg', names, 2)
  assert.deepEqual(fallback.map((item) => item.name), ['c.jpg', 'a.jpg'])
  assert.throws(() => parseAiRanking('no file names here', names, 2), /无法解析/)
})

test('AI selection job submits group-bounded batches, updates progress after each return, and selects the highest scores', async () => {
  const { root, folder } = await fixture()
  try {
    const icon = path.resolve('icon.jpg')
    const aiFolder = path.join(root, 'ai-source')
    await mkdir(aiFolder)
    for (const name of ['g1_a.jpg', 'g1_b.jpg', 'g1_c.jpg', 'g2_a.jpg', 'g2_b.jpg']) {
      await copyFile(icon, path.join(aiFolder, name))
    }
    const groups = [['g1_a.jpg', 'g1_b.jpg', 'g1_c.jpg'], ['g2_a.jpg', 'g2_b.jpg']]
    const calls = []
    const service = new ViewAndSelectorService({
      aiRequest: async ({ prompt, images }) => {
        assert.ok(prompt.includes('JSON'))
        calls.push(images.map((image) => image.name))
        assert.ok(images.every((image) => image.bytes.length > 1000 && image.mime.startsWith('image/')))
        const ranking = images.map((image, index) => ({ name: image.name, score: 90 - index * 10 }))
        return { text: JSON.stringify({ ranking }), usage: { inputTokens: images.length * 100, outputTokens: images.length * 10 } }
      },
    })
    const plan = await service.prepareAiSelection({
      folder: aiFolder, groups, batchSize: 2, pickCount: 3, includeSameName: false, useHdImages: false,
    })
    assert.deepEqual(plan.batches.map((batch) => batch.names), [
      ['g1_a.jpg', 'g1_b.jpg'], ['g1_c.jpg'], ['g2_a.jpg', 'g2_b.jpg'],
    ])
    const progress = []
    const result = await service.runAiSelection(plan, {
      signal: new AbortController().signal,
      progress: (current, total, message) => progress.push({ current, total, message }),
    })
    assert.deepEqual(calls, [['g1_a.jpg', 'g1_b.jpg'], ['g1_c.jpg'], ['g2_a.jpg', 'g2_b.jpg']])
    assert.deepEqual(progress.map((entry) => entry.current), [0, 2, 3, 5])
    assert.ok(progress.every((entry) => entry.total === 5))
    assert.ok(progress.slice(1).every((entry) => /已完成第/.test(entry.message)))
    assert.deepEqual(result.selected, ['g1_a.jpg', 'g1_c.jpg', 'g2_a.jpg'])
    let output = JSON.parse(await readFile(path.join(aiFolder, GROUP_FILE_NAME), 'utf8'))
    assert.deepEqual(output.AiSelectPhoto, result.selected)
    assert.deepEqual(output.groups, [])
    assert.equal(result.requested, 3)
    assert.equal(result.total, 5)
    assert.equal(result.batches, 3)
    assert.equal(result.usage.inputTokens, 500)
    assert.equal(result.usage.outputTokens, 50)
    assert.deepEqual(result.failedImages, [])
    assert.deepEqual(result.failedBatches, [])

    const job = await service.startAiSelectionJob({ folder: aiFolder, groups, batchSize: 2, pickCount: 2 })
    const finished = await service.waitForJob(job.id)
    assert.equal(finished.status, 'done')
    assert.equal(finished.type, 'ai-selection')
    assert.equal(finished.total, 5)
    assert.equal(finished.progress, 5)
    assert.equal(finished.result.selected.length, 2)
    output = JSON.parse(await readFile(path.join(aiFolder, GROUP_FILE_NAME), 'utf8'))
    assert.deepEqual(output.AiSelectPhoto, finished.result.selected, 'the newest selection replaces only AiSelectPhoto')
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('AI selection uploads only the selected images and uses their represented group count by default', async () => {
  const { root } = await fixture()
  try {
    const icon = path.resolve('icon.jpg')
    const aiFolder = path.join(root, 'ai-selected')
    await mkdir(aiFolder)
    const groups = Array.from({ length: 4 }, (_, groupIndex) => {
      const prefix = `set${groupIndex + 1}_`
      return [`${prefix}a.jpg`, `${prefix}b.jpg`]
    })
    for (const name of groups.flat()) await copyFile(icon, path.join(aiFolder, name))
    const selectedFiles = [groups[0][0], groups[0][1], groups[1][0], groups[2][1]]
    const calls = []
    const service = new ViewAndSelectorService({
      aiRequest: async ({ images }) => {
        const uploaded = images.map((image) => image.name)
        calls.push(uploaded)
        return {
          text: JSON.stringify({ ranking: uploaded.map((name, index) => ({ name, score: 90 - index })) }),
          usage: { inputTokens: uploaded.length * 10, outputTokens: uploaded.length },
        }
      },
    })
    const plan = await service.prepareAiSelection({
      folder: aiFolder, groups, files: selectedFiles, batchSize: 50, includeSameName: false, useHdImages: false,
    })
    assert.equal(plan.selectedOnly, true)
    assert.equal(plan.inputCount, selectedFiles.length)
    assert.equal(plan.total, selectedFiles.length)
    assert.equal(plan.groupsCount, 3, 'the four selected files cover three groups')
    assert.equal(plan.defaultPickCount, 3)
    assert.equal(plan.pickCount, 3, 'the default pick count follows the selected groups')
    assert.deepEqual(plan.names, selectedFiles)
    assert.deepEqual(plan.batches.flatMap((batch) => batch.names), selectedFiles)

    const result = await service.runAiSelection(plan, { signal: new AbortController().signal, progress() {} })
    assert.deepEqual(calls.flat(), selectedFiles)
    assert.ok(calls.flat().every((name) => selectedFiles.includes(name)), 'no unselected image may reach DeepSeek Flash')
    assert.equal(result.selectedOnly, true)
    assert.equal(result.groupsCount, 3)
    assert.equal(result.requested, 3)
    assert.equal(result.total, selectedFiles.length)
    assert.deepEqual(result.selected, [selectedFiles[0], selectedFiles[2], selectedFiles[3]])
    let output = JSON.parse(await readFile(path.join(aiFolder, GROUP_FILE_NAME), 'utf8'))
    assert.deepEqual(output.AiSelectPhoto, result.selected)
    assert.deepEqual(output.groups, [])

    const job = await service.startAiSelectionJob({ folder: aiFolder, groups, files: selectedFiles, batchSize: 2 })
    const finished = await service.waitForJob(job.id)
    assert.equal(finished.status, 'done')
    assert.equal(finished.result.selectedOnly, true)
    assert.equal(finished.result.total, selectedFiles.length)
    assert.deepEqual(calls.slice(-3), [selectedFiles.slice(0, 2), [selectedFiles[2]], [selectedFiles[3]]])
    assert.ok(calls.slice(-3).flat().every((name) => selectedFiles.includes(name)))
    output = JSON.parse(await readFile(path.join(aiFolder, GROUP_FILE_NAME), 'utf8'))
    assert.deepEqual(output.AiSelectPhoto, finished.result.selected)
    assert.ok(output.AiSelectPhoto.every((name) => selectedFiles.includes(name)))

    const allPlan = await service.prepareAiSelection({ folder: aiFolder, groups, files: [], batchSize: 50 })
    assert.equal(allPlan.selectedOnly, false)
    assert.equal(allPlan.total, 8)
    assert.equal(allPlan.defaultPickCount, 4)
    await assert.rejects(() => service.prepareAiSelection({ folder: aiFolder, groups, files: ['missing.jpg'] }), /不存在/)
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('AI selection rejects missing model service and invalid image selection counts', async () => {
  const { root, folder } = await fixture()
  try {
    const unavailable = new ViewAndSelectorService()
    await assert.rejects(() => unavailable.startAiSelectionJob({ folder }), /DeepSeek Flash/)
    const service = new ViewAndSelectorService({ aiRequest: async () => ({ text: '{"ranking":[]}' }) })
    await assert.rejects(() => service.prepareAiSelection({ folder, batchSize: 0 }), /1–600/)
    await assert.rejects(() => service.prepareAiSelection({ folder, batchSize: 50, pickCount: 3 }), /需要选中的图片数量/)
    await assert.rejects(() => service.prepareAiSelection({ folder: path.join(root, 'missing') }), /无法访问文件夹/)
  } finally { await rm(root, { recursive: true, force: true }) }
})
