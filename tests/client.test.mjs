// 客户端 bundle 的静态自测：node --test tests/client.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '..')
const source = readFileSync(path.join(root, 'client.js'), 'utf8')

function loadFactory() {
  let definition
  const window = { __ModuleLoader__: { load(value) { definition = value } } }
  new Function('window', source)(window)
  assert.ok(definition, 'bundle must call window.__ModuleLoader__.load')
  const fakeReact = {
    createElement() { return null },
    useState() { return [undefined, () => {}] },
    useEffect() {}, useRef() { return { current: null } }, useMemo(fn) { return fn() },
    useLayoutEffect() {}, useCallback(fn) { return fn },
  }
  return { definition, fakeReact }
}

test('client bundle registers under package name and exposes slots/locale injection', () => {
  const { definition, fakeReact } = loadFactory()
  assert.equal(definition.id, 'dsh-photo-view-and-selector')
  assert.equal(typeof definition.factory, 'function')
  const exports = definition.factory(() => fakeReact)
  assert.equal(exports.name, 'photo-view-and-selector')
  assert.deepEqual(exports.inject, ['slots', 'locale'])
  assert.equal(typeof exports.apply, 'function')
  assert.ok(exports.__i18n)
})

test('client dictionaries are balanced and every static tr() key exists', () => {
  const { definition, fakeReact } = loadFactory()
  const exports = definition.factory(() => fakeReact)
  const { EN, ZH } = exports.__i18n
  assert.deepEqual(Object.keys(ZH).sort(), Object.keys(EN).sort())
  for (const key of Object.keys(EN)) assert.equal(ZH[key], key)
  const used = []
  const re = /\btr\('((?:[^'\\]|\\.)*)'/g
  let match
  while ((match = re.exec(source)) !== null) {
    try {
      const key = Function("'use strict'; return '" + match[1] + "'")()
      used.push(key)
    } catch { /* ignore non-static fragments */ }
  }
  const missing = [...new Set(used)].filter((key) => !(key in EN))
  assert.deepEqual(missing, [], 'tr() keys missing from EN: ' + missing.join(' | '))
})

test('theme variables are only DSH alias tokens plus the frame clearance variable', () => {
  const { definition, fakeReact } = loadFactory()
  const exports = definition.factory(() => fakeReact)
  assert.ok(exports)
  const vars = [...new Set([...source.matchAll(/var\((--[a-z0-9-]+)/g)].map((m) => m[1]))]
  const illegal = vars.filter((name) => !name.startsWith('--dsw-alias-') && name !== '--dsh-frame-top-clearance')
  assert.deepEqual(illegal, [])
})

test('client never imports Harness Client packages as a module or touches document.body outside its modal portal', () => {
  assert.doesNotMatch(source, /require\(['"]@deepseek-ai\/dsh-client/)
  assert.doesNotMatch(source, /document\.body/)
  assert.doesNotMatch(source, /createRoot\(/)
})

function loaderHarness() {
  const { definition, fakeReact } = loadFactory()
  const exports = definition.factory(() => fakeReact)
  return exports.__loader.ImageLoadController
}

function makeTask(index, kind = 'thumb') {
  return {
    key: `k${index}`, kind, folder: 'F', name: `${index}.jpg`, version: 'v', edge: kind === 'image' ? 0 : 1280, index,
    url: `mock://${kind}/${index}`,
  }
}

async function settle() {
  await new Promise((resolve) => setTimeout(resolve, 0))
  await Promise.resolve()
}

function installDeferredFetch() {
  const oldFetch = globalThis.fetch
  const oldCreate = URL.createObjectURL
  const oldRevoke = URL.revokeObjectURL
  const calls = []
  const pending = []
  const aborted = []
  const revoked = []
  globalThis.fetch = (url, { signal } = {}) => {
    calls.push(url)
    return new Promise((resolve, reject) => {
      const entry = { url, resolve, reject }
      pending.push(entry)
      if (signal) {
        signal.addEventListener('abort', () => {
          const index = pending.indexOf(entry)
          if (index >= 0) pending.splice(index, 1)
          aborted.push(url)
          const error = new Error('aborted')
          error.name = 'AbortError'
          reject(error)
        }, { once: true })
      }
    })
  }
  URL.createObjectURL = (blob) => `blob:${blob.tag}`
  URL.revokeObjectURL = (url) => { revoked.push(url) }
  const resolveNext = async () => {
    const entry = pending.shift()
    assert.ok(entry, 'a pending fetch should exist')
    entry.resolve({ ok: true, blob: async () => ({ tag: entry.url }) })
    await settle()
  }
  const restore = () => {
    globalThis.fetch = oldFetch
    URL.createObjectURL = oldCreate
    URL.revokeObjectURL = oldRevoke
  }
  return { calls, pending, aborted, revoked, resolveNext, restore }
}

test('ImageLoadController publishes each decoded image progressively with bounded preview workers', async () => {
  const ImageLoadController = loaderHarness()
  const harness = installDeferredFetch()
  let notifications = 0
  try {
    const controller = new ImageLoadController(() => { notifications += 1 })
    controller.configure({ previewWorkers: 2, hqWorkers: 1, previewCacheSize: 8, loadAllThumbnails: false })
    controller.setDesired([0, 1, 2, 3, 4, 5].map((index) => makeTask(index)), 0)
    assert.equal(controller.active.size, 2, 'only the configured number of preview workers may run')
    assert.deepEqual(harness.calls, ['mock://thumb/0', 'mock://thumb/1'])

    // 1 号图片先完成：必须立刻变为 ready 并产生一个可显示的 URL，其他图片仍在加载。
    const first = harness.pending.find((item) => item.url === 'mock://thumb/1')
    first.resolve({ ok: true, blob: async () => ({ tag: 'first' }) })
    await settle()
    assert.equal(controller.getDisplay('k1').state, 'ready')
    assert.equal(controller.getDisplay('k1').url, 'blob:first')
    assert.equal(controller.getDisplay('k0').state, 'loading')
    assert.ok(controller.summary().ready >= 1)
    assert.ok(harness.calls.includes('mock://thumb/2'), 'a finished worker immediately pulls the next queued image')
    assert.ok(!harness.calls.includes('mock://thumb/5'), 'queued images beyond the worker limit must wait')
    assert.ok(notifications > 0)

    for (let guard = 0; guard < 30 && controller.summary().ready < 6; guard += 1) {
      await harness.resolveNext()
      assert.ok(controller.active.size <= 2, 'active preview loads never exceed the configured worker count')
    }
    const summary = controller.summary()
    assert.equal(summary.ready, 6)
    assert.equal(summary.active, 0)
    assert.equal(summary.queued, 0)
    assert.equal(controller.queue.length, 0)
  } finally { harness.restore() }
})

test('ImageLoadController aborts out-of-view loads and reuses the freed workers', async () => {
  const ImageLoadController = loaderHarness()
  const harness = installDeferredFetch()
  try {
    const controller = new ImageLoadController(() => {})
    controller.configure({ previewWorkers: 2, hqWorkers: 1, previewCacheSize: 80 })
    controller.setDesired([0, 1, 2, 3, 4, 5].map((index) => makeTask(index)), 0)
    assert.deepEqual(harness.calls, ['mock://thumb/0', 'mock://thumb/1'])
    controller.setDesired([10, 11, 12].map((index) => makeTask(index)), 10)
    assert.deepEqual(harness.aborted.sort(), ['mock://thumb/0', 'mock://thumb/1'])
    assert.deepEqual(harness.calls.slice(-2), ['mock://thumb/10', 'mock://thumb/11'])
    assert.equal(controller.active.size, 2)
    await harness.resolveNext()
    await harness.resolveNext()
    assert.equal(controller.getDisplay('k10').state, 'ready')
    assert.equal(controller.getDisplay('k11').state, 'ready')
    assert.ok(harness.calls.includes('mock://thumb/12'))
  } finally { harness.restore() }
})

test('ImageLoadController uses the smaller full-quality worker pool and evicts non-visible cache entries', async () => {
  const ImageLoadController = loaderHarness()
  const harness = installDeferredFetch()
  try {
    const controller = new ImageLoadController(() => {})
    controller.configure({ previewWorkers: 8, hqWorkers: 1, previewCacheSize: 8 })
    controller.setDesired([0, 1, 2].map((index) => makeTask(index, 'image')), 0)
    assert.equal(controller.active.size, 1, 'exactly one full-quality worker is active')
    assert.deepEqual(harness.calls, ['mock://image/0'])

    controller.setDesired([100, 101, 102, 103, 104, 105, 106, 107, 108, 109].map((index) => makeTask(index)), 0)
    for (let guard = 0; guard < 20 && controller.summary().ready < 10; guard += 1) await harness.resolveNext()
    assert.equal(controller.summary().ready, 10)
    assert.equal(controller.entries.size, 10, 'desired entries are not evicted while still visible')
    controller.setDesired([], 0)
    assert.equal(controller.entries.size, 8, 'non-visible thumbnails above the cache limit are evicted')
    assert.ok(harness.revoked.length >= 2)
  } finally { harness.restore() }
})

test('wheelScrollDelta moves one preview row when the viewport is taller than a tile, otherwise a fixed 45px step', () => {
  const { definition, fakeReact } = loadFactory()
  const { wheelScrollDelta } = definition.factory(() => fakeReact).__helpers

  // 视图区高于一行图片：每档滚轮正好移动一行（一格高度）。
  assert.equal(wheelScrollDelta(700, 200, 100, 0), 200)
  assert.equal(wheelScrollDelta(700, 200, -100, 0), -200)
  assert.equal(wheelScrollDelta(700, 200, 200, 0), 400)
  assert.equal(wheelScrollDelta(700, 200, 3, 1), 200) // line-mode wheel notch

  // 图片高度 >= 视图区高度：固定 45px/档。
  assert.equal(wheelScrollDelta(320, 320, 100, 0), 45)
  assert.equal(wheelScrollDelta(300, 320, -100, 0), -45)
  assert.equal(wheelScrollDelta(300, 320, -200, 0), -90)

  // 触控板/高精度滚轮的细小像素增量按比例平滑滚动。
  assert.equal(wheelScrollDelta(700, 200, 10, 0), 20)
  assert.equal(wheelScrollDelta(300, 320, 10, 0), 4.5)
  assert.equal(wheelScrollDelta(700, 200, 0, 0), 0)
})

test('tileMetrics reserves placeholder grid slots and clamps the single-column horizontal offset', () => {
  const { definition, fakeReact } = loadFactory()
  const { tileMetrics } = definition.factory(() => fakeReact).__helpers
  const grid = tileMetrics(1, 1000, 17, 5)
  assert.equal(grid.cols, 8)
  assert.equal(grid.tile, 125)
  assert.equal(grid.rows, Math.ceil((17 + 5) / 8))
  assert.equal(grid.contentHeight, grid.rows * 125)
  const oneCol = tileMetrics(8, 1000, 10, 0)
  assert.equal(oneCol.tile, 580)
  assert.equal(oneCol.offsetX, 210)
  assert.equal(tileMetrics(8, 1000, 10, 0, 100).offsetX, 100)
  assert.equal(tileMetrics(8, 1000, 10, 0, 999).offsetX, 420)
})

test('toolbar removes the standalone Open button, tiles its action row, and exposes shortcut tooltips', () => {
  assert.doesNotMatch(source, /tr\('打开'\)/)
  assert.match(source, /className: 'pc-toolrow pc-actionrow'/)
  assert.match(source, /\.pc-actionrow \.pc-btn \{ flex: 1 1 0;/)
  assert.match(source, /title: tr\('全选 \(Ctrl\+A\)'\)/)
  assert.match(source, /title: tr\('全不选 \(Esc\)'\)/)
  assert.match(source, /title: tr\('按文件名匹配 \(Enter\)'\)/)
  assert.match(source, /'aria-keyshortcuts': 'Control\+Shift\+S'/)
  assert.match(source, /className: 'pc-key'/)
  assert.match(source, /h\('kbd', \{ className: 'pc-key' \}, 'Ctrl\+C'\)/)
  assert.match(source, /className: 'pc-toolrow pc-matchrow'/)
  assert.match(source, /\.pc-matchrow \.pc-match \{ flex: 1 1 auto;/)
  assert.match(source, /\.pc-matchrow \.pc-count \{ flex: 0 0 178px;/)
})

test('single-column zoom text adds the percent sign exactly once', () => {
  const { definition, fakeReact } = loadFactory()
  const { formatPercent } = definition.factory(() => fakeReact).__helpers
  assert.equal(formatPercent(1), '100%')
  assert.equal(formatPercent(0.58), '58%')
  assert.match(source, /'1 列 · \{pct\}': '1 column · \{pct\}'/)
  assert.doesNotMatch(source, /'1 列 · \{pct\}%'/)
})

test('grouped grid layout adds headers and gaps, maps names to tiles, and keeps placeholder slots per group', () => {
  const { definition, fakeReact } = loadFactory()
  const helpers = definition.factory(() => fakeReact).__helpers
  const images = Array.from({ length: 6 }, (_, i) => ({ name: `img_${i}` }))
  const groups = [['img_0', 'img_2'], ['img_1', 'img_5', 'img_3', 'img_4']]
  const layout = helpers.buildGridLayout(0, 1000, images, groups, 0, null)
  assert.equal(layout.cols, 10)
  assert.equal(layout.tile, 100)
  assert.equal(layout.grouped, true)
  assert.equal(layout.sections.length, 2)
  assert.equal(layout.sections[0].headerTop, 0)
  assert.equal(layout.sections[0].tileTop, 34)
  assert.equal(layout.sections[1].headerTop, 34 + 100 + 12)
  assert.equal(layout.sections[1].tileTop, 180)
  assert.equal(layout.contentHeight, 280)
  assert.equal(layout.positions[0].top, 34)
  assert.equal(layout.positions[0].left, 0)
  assert.equal(layout.positions[2].left, 100)
  assert.equal(layout.positions[1].top, 180)
  assert.equal(layout.positions[3].left, 200)

  const headers = helpers.collectVisibleHeaders(layout, 0, 320, 0)
  assert.deepEqual(headers.map((item) => item.sectionIndex), [0, 1])
  const tiles = helpers.collectVisibleTiles(layout, 0, 320, 0)
  assert.equal(tiles.length, 6)
  assert.equal(tiles.find((item) => item.index === 0).top, 34)
  assert.equal(tiles.find((item) => item.index === 1).top, 180)
  assert.equal(helpers.layoutHitTest(layout, 5, 10), null) // group header is not a tile
  assert.equal(helpers.layoutHitTest(layout, 5, 40).index, 0)
  assert.equal(helpers.layoutHitTest(layout, 205, 200).index, 3)

  const shifted = helpers.buildGridLayout(0, 1000, images, [images.map((item) => item.name)], 3, null)
  assert.equal(shifted.sections[0].rows, 1)
  assert.equal(shifted.positions[0].left, 300)
  assert.equal(shifted.positions[2].left, 500)
  assert.equal(helpers.layoutHitTest(shifted, 5, 40), null) // placeholder slot
  assert.equal(helpers.layoutHitTest(shifted, 305, 40).index, 0)

  const partial = helpers.buildGridLayout(0, 1000, images, [['img_0', 'img_2']], 0, null)
  assert.equal(partial.sections.length, 2)
  assert.equal(partial.sections[0].groupIndex, 0)
  assert.equal(partial.sections[0].ungrouped, false)
  assert.equal(partial.sections[1].ungrouped, true)
  assert.equal(partial.sections[1].groupIndex, null)
  assert.deepEqual(partial.sections[1].indexes, [1, 3, 4, 5])

  const perGroup = helpers.buildGridLayout(0, 1000, images, groups, 3, null, 1)
  assert.equal(perGroup.sections[0].rows, 1)
  assert.equal(perGroup.positions[0].left, 0, 'the non-anchor group keeps its original columns')
  assert.equal(perGroup.positions[1].left, 300, 'only the anchor group receives the placeholder slots')
  assert.equal(perGroup.positions[3].left, 500)
  assert.equal(helpers.layoutHitTest(perGroup, 5, 40).index, 0)
  assert.equal(helpers.layoutHitTest(perGroup, 5, 180), null)
  assert.equal(helpers.layoutHitTest(perGroup, 305, 180).index, 1)
})

test('grouped wheel scrolling advances the first fully visible row across group headers and gaps', () => {
  const { definition, fakeReact } = loadFactory()
  const helpers = definition.factory(() => fakeReact).__helpers
  const images = Array.from({ length: 14 }, (_, i) => ({ name: `row_${i}` }))
  const groups = [images.slice(0, 2).map((item) => item.name), images.slice(2).map((item) => item.name)]
  const layout = helpers.buildGridLayout(0, 1000, images, groups)
  assert.deepEqual(helpers.layoutImageRows(layout).map((row) => row.top), [34, 180, 280])

  // 34 -> 180 (146px) crosses a group header; 180 -> 280 (100px) is a normal row.
  assert.equal(helpers.groupedWheelScrollTop(layout, 0, 500, 100, 0), 146)
  assert.equal(helpers.groupedWheelScrollTop(layout, 146, 500, 100, 0), 246)
  assert.equal(helpers.groupedWheelScrollTop(layout, 246, 500, -100, 0), 146)
  assert.equal(helpers.groupedWheelScrollTop(layout, 146, 500, -100, 0), 0)
  assert.equal(helpers.groupedWheelScrollTop(layout, 246, 500, 100, 0), null)
  // 一个普通滚轮事件永远只走一行，设备上报更大的 deltaY 也不能跳两行。
  assert.equal(helpers.groupedWheelScrollTop(layout, 0, 500, 200, 0), 146)
  assert.equal(helpers.groupedWheelScrollTop(layout, 0, 500, 120, 0), 146)
  assert.equal(helpers.groupedWheelScrollTop(layout, 146, 500, -240, 1), 0)

  // 从任意滚动位置开始：第一条完整可见行在 y=120 时，下一行间距 100，不能只滚 100
  // 让旧行仍完整可见；应额外推到 181，使 280 行成为新的第一条完整可见行。
  assert.equal(helpers.groupedWheelScrollTop(layout, 60, 500, 100, 0), 181)
  assert.equal(helpers.wheelScrollDelta(500, 100, 100, 0), 100) // 非分组网格保持原行为
})

test('AI selection planning keeps groups as hard boundaries and never fills spare capacity from the next group', () => {
  const { definition, fakeReact } = loadFactory()
  const { aiSelectionPlan } = definition.factory(() => fakeReact).__helpers
  const names = [
    ...Array.from({ length: 40 }, (_, i) => `g1_${String(i).padStart(2, '0')}.jpg`),
    ...Array.from({ length: 20 }, (_, i) => `g2_${String(i).padStart(2, '0')}.jpg`),
  ]
  const grouped = aiSelectionPlan(names, [names.slice(0, 40), names.slice(40)], { batchSize: 50, includeSameName: false })
  assert.deepEqual(grouped.batches.map((batch) => batch.length), [40, 20])
  assert.deepEqual(grouped.batches[0], names.slice(0, 40))
  assert.deepEqual(grouped.batches[1], names.slice(40))
  assert.equal(grouped.defaultPickCount, 2)

  // 超过单次上限的组只在组内拆批，余数不会和下一组混在一起。
  const splitNames = [...names.slice(0, 6), ...names.slice(40, 43)]
  const split = aiSelectionPlan(splitNames, [splitNames.slice(0, 6), splitNames.slice(6)], { batchSize: 4, includeSameName: false })
  assert.deepEqual(split.batches.map((batch) => batch.length), [4, 2, 3])
  assert.ok(split.batches[1].every((name) => name.startsWith('g1_')))
  assert.ok(split.batches[2].every((name) => name.startsWith('g2_')))

  const ungrouped = aiSelectionPlan(Array.from({ length: 12 }, (_, i) => `u_${i}.jpg`), [], { batchSize: 5, includeSameName: false })
  assert.deepEqual(ungrouped.batches.map((batch) => batch.length), [5, 5, 2])
  assert.equal(ungrouped.defaultPickCount, 10)
  assert.equal(aiSelectionPlan(['a.png', 'b.png'], [], {}).defaultPickCount, 2)
})

test('AI selection same-name filtering keeps a JPG/PNG representative by default and includes every variant when enabled', () => {
  const { definition, fakeReact } = loadFactory()
  const { aiSelectionPlan } = definition.factory(() => fakeReact).__helpers
  const names = ['DSC07829.ARW', 'DSC07829.jpg', 'DSC07830.JPG', 'DSC07831.png', 'DSC07831.ARW', 'other.NEF']
  const groups = [['DSC07829.ARW', 'DSC07829.jpg'], ['DSC07830.JPG'], ['DSC07831.png', 'DSC07831.ARW'], ['other.NEF']]
  const filtered = aiSelectionPlan(names, groups, { batchSize: 50, includeSameName: false })
  assert.deepEqual(filtered.names, ['DSC07829.jpg', 'DSC07830.JPG', 'DSC07831.png', 'other.NEF'])
  assert.deepEqual(filtered.groups, [['DSC07829.jpg'], ['DSC07830.JPG'], ['DSC07831.png'], ['other.NEF']])
  assert.equal(filtered.defaultPickCount, 4)
  const included = aiSelectionPlan(names, groups, { batchSize: 50, includeSameName: true })
  assert.deepEqual(included.names, names)
  assert.equal(included.total, names.length)
})

test('AI cost estimate follows the selected quality and Beijing-time peak window', () => {
  const { definition, fakeReact } = loadFactory()
  const { aiSelectionCost, aiSelectionPeriod, formatAiMoney } = definition.factory(() => fakeReact).__helpers
  const mondayPeak = new Date('2026-12-21T08:30:00Z') // 16:30 Beijing
  const mondayOffpeak = new Date('2026-12-21T10:00:00Z') // 18:00 Beijing
  const sundayOffpeak = new Date('2026-12-20T02:00:00Z') // Sunday 10:00 Beijing
  assert.equal(aiSelectionPeriod(mondayPeak), 'peak')
  assert.equal(aiSelectionPeriod(mondayOffpeak), 'offpeak')
  assert.equal(aiSelectionPeriod(sundayOffpeak), 'offpeak')
  assert.equal(aiSelectionPeriod(new Date('2026-12-21T03:59:00Z')), 'peak') // 11:59
  assert.equal(aiSelectionPeriod(new Date('2026-12-21T04:00:00Z')), 'offpeak') // 12:00
  assert.equal(aiSelectionPeriod(new Date('2026-12-21T05:59:00Z')), 'offpeak') // 13:59
  assert.equal(aiSelectionPeriod(new Date('2026-12-21T06:00:00Z')), 'peak') // 14:00

  const lowPeak = aiSelectionCost(false, 50, mondayPeak)
  assert.deepEqual({ tokens: lowPeak.tokens, cny: lowPeak.cnyMicro, usd: lowPeak.usdMicro }, { tokens: 10000, cny: 200000, usd: 30000 })
  const highPeak = aiSelectionCost(true, 50, mondayPeak)
  assert.deepEqual({ tokens: highPeak.tokens, cny: highPeak.cnyMicro, usd: highPeak.usdMicro }, { tokens: 50000, cny: 750000, usd: 100000 })
  const highOffpeak = aiSelectionCost(true, 50, mondayOffpeak)
  assert.deepEqual({ tokens: highOffpeak.tokens, cny: highOffpeak.cnyMicro, usd: highOffpeak.usdMicro }, { tokens: 50000, cny: 350000, usd: 50000 })
  const lowOffpeak = aiSelectionCost(false, 50, mondayOffpeak)
  assert.deepEqual({ tokens: lowOffpeak.tokens, cny: lowOffpeak.cnyMicro, usd: lowOffpeak.usdMicro }, { tokens: 10000, cny: 100000, usd: 15000 })
  assert.equal(formatAiMoney(750000), '0.75')
  assert.equal(formatAiMoney(30000), '0.03')
  assert.equal(formatAiMoney(300), '0.0003')
})
