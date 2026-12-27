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

test('toolbar removes the standalone Open button, wraps its action row, and exposes shortcut tooltips', () => {
  assert.doesNotMatch(source, /tr\('打开'\)/)
  assert.match(source, /className: 'pc-toolrow pc-actionrow'/)
  assert.match(source, /\.pc-actionrow \.pc-btn \{ flex: 1 0 auto; min-width: max-content;/)
  assert.match(source, /title: tr\('全选 \(Ctrl\+A\)'\)/)
  assert.match(source, /title: tr\('全不选 \(Esc\)'\)/)
  assert.match(source, /title: tr\('按文件名匹配 \(Enter\)'\)/)
  assert.match(source, /'aria-keyshortcuts': 'Control\+Shift\+S'/)
  assert.match(source, /className: 'pc-key'/)
  assert.match(source, /h\('kbd', \{ className: 'pc-key' \}, 'Ctrl\+C'\)/)
  assert.match(source, /className: 'pc-toolrow pc-matchrow'/)
  assert.match(source, /\.pc-matchrow \.pc-match \{ flex: 1 1 280px;/)
  assert.match(source, /\.pc-matchrow \.pc-count \{ flex: 0 0 auto;/)
})

test('every main-interface button uses the same 32px height as Copy to folder', () => {
  const rule = source.match(/(\.pc-header \.pc-btn,[\s\S]*?\.pc-group-header \.pc-btn) \{([^}]*)\}/)
  assert.ok(rule, 'main interface button height rule must exist')
  for (const selector of [
    '.pc-header .pc-btn', '.pc-header .pc-icon-btn', '.pc-banner .pc-btn', '.pc-banner .pc-icon-btn',
    '.pc-toolbar .pc-btn', '.pc-toolbar .pc-icon-btn', '.pc-jobbar .pc-btn', '.pc-group-header .pc-btn',
  ]) assert.ok(rule[1].includes(selector), `missing main button selector ${selector}`)
  assert.doesNotMatch(rule[1], /\.pc-modal|\.pc-single/, 'dialog buttons are intentionally outside the main-interface scope')
  assert.match(rule[2], /\bheight: 32px;/)
  assert.match(rule[2], /\bmin-height: 32px;/)
  assert.match(source, /\.pc-header \.pc-icon-btn,\s*\.pc-banner \.pc-icon-btn,\s*\.pc-toolbar \.pc-icon-btn \{ width: 32px; \}/)
  assert.match(source, /\.pc-actionrow \.pc-btn \{[^}]*min-height: 32px;/, 'Copy to folder remains a 32px reference button')
})

test('toolbar controls wrap progressively by content width without forced stacking or clipped labels', () => {
  const cssStart = source.indexOf('const CSS = `')
  const cssEnd = source.indexOf('\n`', cssStart)
  const css = source.slice(cssStart, cssEnd)
  assert.doesNotMatch(css, /@container[^{]*\{\s*\.pc-(?:matchrow|actionrow)/, 'toolbar rows must not switch layout at a fixed breakpoint')
  assert.doesNotMatch(css, /\.pc-toolbar \{[^}]*container-(?:type|name):/, 'toolbar rows must wrap by available width instead of a container-query breakpoint')
  assert.doesNotMatch(css, /\.pc-actionrow \.pc-key \{[^}]*display:\s*none/, 'shortcut labels must remain readable at every width')
  assert.doesNotMatch(css, /\.pc-actionrow \.pc-btn > svg \{[^}]*display:\s*none/, 'action icons must remain visible at every width')
  assert.match(css, /\.pc-actionrow \.pc-actiongroup \{[^}]*flex-wrap: wrap; gap: 5px; \}/)
  assert.match(css, /\.pc-actionrow \.pc-btn \{[^}]*flex: 1 0 auto; min-width: max-content;[^}]*overflow: visible; white-space: nowrap; font-size: 12px; \}/)
  assert.match(css, /\.pc-actionrow \.pc-btn > svg \{ display: block; \}/)
  assert.match(css, /\.pc-matchrow \{ width: 100%; \}/)
  assert.match(css, /\.pc-matchrow \.pc-match \{ flex: 1 1 280px; min-width: 0; max-width: none; flex-wrap: wrap; \}/)
  assert.match(css, /\.pc-matchrow \.pc-match \.pc-input \{ flex: 1 1 140px; min-width: 80px; \}/)
  assert.match(css, /\.pc-matchrow > \.pc-group:not\(\.pc-match\) \{ display: contents; \}/, 'selection and zoom groups must expose their buttons to the wrapping row without dissolving the search form')
  assert.match(css, /\.pc-matchrow \.pc-btn \{ flex: 0 0 auto; min-width: 84px; \}/)
  assert.match(css, /\.pc-matchrow \.pc-count \{[^}]*max-width: 100%;[^}]*white-space: normal; overflow: visible; text-overflow: clip; \}/)
  assert.match(css, /\.pc-matchrow \.pc-zoom \{ flex: 0 0 auto; margin-left: 0; \}/)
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

test('AI selection with selected images only plans those images and defaults to their represented group count', () => {
  const { definition, fakeReact } = loadFactory()
  const { aiSelectionPlan } = definition.factory(() => fakeReact).__helpers
  const groups = Array.from({ length: 13 }, (_, groupIndex) => [
    `g${String(groupIndex + 1).padStart(2, '0')}_a.jpg`,
    `g${String(groupIndex + 1).padStart(2, '0')}_b.jpg`,
  ])
  const images = groups.flat()
  const selectedNames = groups.slice(0, 10).flatMap((group, groupIndex) => (groupIndex < 2 ? group : [group[0]]))
  const plan = aiSelectionPlan(images, groups, { batchSize: 3, selectedNames, includeSameName: false })
  assert.equal(plan.selectedOnly, true)
  assert.equal(plan.inputCount, 12)
  assert.equal(plan.total, 12)
  assert.equal(plan.groupsCount, 10)
  assert.equal(plan.defaultPickCount, 10, '10 represented groups out of 13 give a default pick count of 10')
  assert.deepEqual(plan.names, selectedNames)
  assert.deepEqual(plan.batches.flat(), selectedNames)
  assert.ok(plan.batches.every((batch) => batch.length <= 3))
  assert.equal(plan.batches.flat().filter((name) => selectedNames.includes(name)).length, selectedNames.length)
  assert.ok(plan.batches.flat().every((name) => selectedNames.includes(name)), 'unselected images must never be batched')

  const oneGroup = aiSelectionPlan(images, groups, { batchSize: 3, selectedNames: [groups[4][0]] })
  assert.equal(oneGroup.groupsCount, 1)
  assert.equal(oneGroup.defaultPickCount, 1)
  assert.deepEqual(oneGroup.names, [groups[4][0]])

  const allImages = aiSelectionPlan(images, groups, { batchSize: 3, selectedNames: [], includeSameName: false })
  assert.equal(allImages.selectedOnly, false)
  assert.equal(allImages.total, 26)
  assert.equal(allImages.groupsCount, 13)
  assert.equal(allImages.defaultPickCount, 13)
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
  const selectedRaw = aiSelectionPlan(names, groups, { batchSize: 50, includeSameName: false, selectedNames: ['DSC07829.ARW'] })
  assert.deepEqual(selectedRaw.names, ['DSC07829.ARW'], 'an unselected same-name JPG must not replace or join the selected RAW')
  assert.equal(selectedRaw.defaultPickCount, 1)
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

test('manual group moves clear the moved selection after regrouping', () => {
  for (const callback of ['createGroupFromSelection', 'assignSelectionToGroup']) {
    const start = source.indexOf(`const ${callback} = useCallback(`)
    assert.ok(start >= 0, `${callback} should exist`)
    const end = source.indexOf('\n      }, [', start)
    assert.ok(end > start, `${callback} should end with a dependency list`)
    const body = source.slice(start, end)
    const regroupAt = body.indexOf('applyManualGroups(')
    const clearAt = body.indexOf('clearSelection()')
    assert.ok(regroupAt >= 0, `${callback} should regroup the selection`)
    assert.ok(clearAt > regroupAt, `${callback} should clear the selection after regrouping`)
    const deps = source.slice(end, source.indexOf(')', end) + 1)
    assert.match(deps, /\bclearSelection\b/, `${callback} should depend on clearSelection`)
  }
})

test('grouping tiers default to the requested strict, standard, and loose thresholds', () => {
  const { definition, fakeReact } = loadFactory()
  const { normalizeGroupingTiers, validGroupingTier } = definition.factory(() => fakeReact).__helpers
  assert.deepEqual(normalizeGroupingTiers(undefined), {
    strict: { dThreshold: 18, aThreshold: 22, aspectTolerance: 0.06, correlationThreshold: 0.70 },
    standard: { dThreshold: 25, aThreshold: 30, aspectTolerance: 0.10, correlationThreshold: 0.50 },
    loose: { dThreshold: 35, aThreshold: 40, aspectTolerance: 0.16, correlationThreshold: 0.32 },
  })
  const customized = normalizeGroupingTiers({
    strict: { dThreshold: 3, aThreshold: 70, aspectTolerance: 0.1, correlationThreshold: 1.5 },
    loose: { dThreshold: -1, aThreshold: 14, aspectTolerance: -0.1, correlationThreshold: 0.5 },
  })
  assert.deepEqual(customized.strict, { dThreshold: 3, aThreshold: 22, aspectTolerance: 0.1, correlationThreshold: 0.70 })
  assert.deepEqual(customized.loose, { dThreshold: 35, aThreshold: 14, aspectTolerance: 0.16, correlationThreshold: 0.5 })
  assert.equal(validGroupingTier('strict'), 'strict')
  assert.equal(validGroupingTier('unknown'), 'standard')
  assert.equal(validGroupingTier('high'), 'strict', 'old preference ids are migrated')
  assert.equal(normalizeGroupingTiers({ medium: { dThreshold: 9 } }).standard.dThreshold, 9, 'legacy tier keys are read')
  const defaults = normalizeGroupingTiers(undefined)
  for (const key of ['dThreshold', 'aThreshold', 'aspectTolerance']) {
    assert.ok(defaults.strict[key] <= defaults.standard[key] && defaults.standard[key] <= defaults.loose[key])
  }
  assert.ok(defaults.strict.correlationThreshold >= defaults.standard.correlationThreshold
    && defaults.standard.correlationThreshold >= defaults.loose.correlationThreshold)
})

test('grouping uses the unified dialog and sends the selected tier to full regrouping', () => {
  assert.match(source, /tr\('图片分组…'\)/)
  assert.match(source, /tr\('图片分组'\)/)
  assert.match(source, /label: '人物分组'/)
  assert.match(source, /label: '相似分组'/)
  assert.match(source, /groupedView \? tr\('关闭分组'\)/)
  assert.match(source, /tr\('使用上次分组'\)/)
  assert.match(source, /tr\('重新分组'\)/)
  assert.doesNotMatch(source, /tr\('按当前参数分组'\)/)
  assert.doesNotMatch(source, /tr\('显示分组'\)/)
  assert.doesNotMatch(source, /tr\('取消相似分组'\)/)
  assert.match(source, /setModal\(\{ type: 'grouping' \}\); void refreshFaceStatus\(\)/)
  assert.match(source, /function GroupingDialog\(\{[\s\S]*?faceResult = null, faceStatus = null, faceParams/)
  const startAt = source.indexOf('const startGrouping = useCallback(')
  const endAt = source.indexOf('const cancelGroupView = useCallback(', startAt)
  assert.ok(startAt >= 0 && endAt > startAt)
  const startGrouping = source.slice(startAt, endAt)
  assert.match(startGrouping, /normalizeGroupingTiers\(prefsRef\.current\.groupingTiers\)\[id\]/)
  assert.match(startGrouping, /total: allImages\.length, \.\.\.params/)
  assert.doesNotMatch(startGrouping, /onlyUngrouped|payload\.files/)
})

test('settings expose editable parameters for all three grouping tiers', () => {
  const settingsAt = source.indexOf('function SettingsDialog(')
  const nextAt = source.indexOf('function TargetFolderDialog(', settingsAt)
  assert.ok(settingsAt >= 0 && nextAt > settingsAt)
  const settings = source.slice(settingsAt, nextAt)
  assert.match(settings, /tr\('相似图片分组档位'\)/)
  assert.match(settings, /GROUPING_TIER_META\.map/)
  assert.match(settings, /tr\('dHash 阈值'\)/)
  assert.match(settings, /tr\('aHash 阈值'\)/)
  assert.match(settings, /tr\('宽高比容差 \(%\)'\)/)
  assert.match(settings, /tr\('相关系数下限'\)/)
  assert.match(settings, /groupingTiers, aiBatchSize, faceGrouping,/)
  assert.match(settings, /title: tr\(GROUPING_PARAM_HELP\.dThreshold\)/)
  assert.match(settings, /title: tr\(GROUPING_PARAM_HELP\.aThreshold\)/)
  assert.match(settings, /title: tr\(GROUPING_PARAM_HELP\.aspectTolerance\)/)
  assert.match(settings, /title: tr\(GROUPING_PARAM_HELP\.correlationThreshold\)/)
})

function renderComponent(componentName, props) {
  return createInteractiveRenderer(componentName, props).render()
}

function createInteractiveRenderer(componentName, props) {
  const { definition, fakeReact } = loadFactory()
  const states = []
  let cursor = 0
  fakeReact.createElement = (type, inputProps, ...children) => ({
    type, props: { ...(inputProps || {}), children: children.length <= 1 ? children[0] : children },
  })
  fakeReact.useState = (initial) => {
    const index = cursor
    cursor += 1
    if (!(index in states)) states[index] = typeof initial === 'function' ? initial() : initial
    return [states[index], (next) => { states[index] = typeof next === 'function' ? next(states[index]) : next }]
  }
  const render = () => {
    cursor = 0
    const exports = definition.factory(() => fakeReact)
    assert.equal(typeof exports.__components[componentName], 'function')
    return exports.__components[componentName](props)
  }
  return { render, states }
}

function collectText(node, output = []) {
  if (typeof node === 'string' || typeof node === 'number') output.push(String(node))
  else if (Array.isArray(node)) for (const child of node) collectText(child, output)
  else if (node && typeof node === 'object' && node.props) {
    for (const [key, value] of Object.entries(node.props)) {
      if (key !== 'children' && (key === 'title' || key === 'footer')) collectText(value, output)
    }
    collectText(node.props.children, output)
  }
  return output
}

function collectElements(node, output = []) {
  if (Array.isArray(node)) for (const child of node) collectElements(child, output)
  else if (node && typeof node === 'object' && node.props) {
    output.push(node)
    for (const value of Object.values(node.props)) collectElements(value, output)
  }
  return output
}

test('grouping dialog renders only the three concise tier options, saved-result choice, and full-regroup warning', () => {
  const { definition, fakeReact } = loadFactory()
  const { normalizeGroupingTiers, normalizeFaceGrouping } = definition.factory(() => fakeReact).__helpers
  const tree = renderComponent('GroupingDialog', {
    imageCount: 12, savedGroupCount: 3, selectedTier: 'loose', tiers: normalizeGroupingTiers(undefined),
    onClose() {}, onUseSaved() {}, onRegroup() {}, onOpenSettings() {}, initialTab: 'similar',
  })
  const text = collectText(tree).join('\n')
  assert.match(text, /Strict/)
  assert.match(text, /Standard/)
  assert.match(text, /Loose/)
  assert.match(text, /dHash ≤35 · aHash ≤40 · Aspect tolerance ≤16% · Correlation ≥0\.32/)
  assert.match(text, /Use last grouping/)
  assert.match(text, /Regroup/)
  assert.match(text, /Last grouping: 3 groups\. Reads the saved result without recalculating\./)
  assert.match(text, /existing groups, including manual edits, will be replaced/)
  assert.doesNotMatch(text, /High \(strict\)|Medium \(standard\)|Low \(loose\)/)
  assert.doesNotMatch(text, /Suited to most bursts|Only merge images|Allow larger differences/)
  assert.doesNotMatch(text, /Before grouping, images|The correlation between normalized grayscale thumbnails is also checked/)
  const buttons = collectElements(tree).filter((node) => node.type === 'button')
  const useSaved = buttons.find((node) => collectText(node).includes('Use last grouping'))
  const regroup = buttons.find((node) => collectText(node).includes('Regroup'))
  const loose = buttons.find((node) => collectText(node).includes('Loose'))
  assert.equal(useSaved.props.disabled, false)
  assert.equal(regroup.props.disabled, false)
  assert.equal(loose.props['aria-pressed'], true)
  assert.equal(buttons.find((node) => collectText(node).includes('Strict')).props['aria-pressed'], false)
  for (const label of ['Strict', 'Standard', 'Loose']) {
    const option = buttons.find((node) => node.props['aria-pressed'] !== undefined && collectText(node).includes(label))
    assert.equal(option.props.title, undefined, 'tier options should not carry descriptive tooltips')
    assert.equal(option.props.children.length, 2, 'each tier option has only its label and parameter summary')
  }
})

test('grouping dialog disables the saved-result action when no grouping has been saved', () => {
  const { definition, fakeReact } = loadFactory()
  const { normalizeGroupingTiers } = definition.factory(() => fakeReact).__helpers
  const tree = renderComponent('GroupingDialog', {
    imageCount: 2, savedGroupCount: 0, selectedTier: 'strict', tiers: normalizeGroupingTiers(undefined),
    onClose() {}, onUseSaved() {}, onRegroup() {}, onOpenSettings() {}, initialTab: 'similar',
  })
  const text = collectText(tree).join('\n')
  assert.match(text, /There is no saved grouping result for this folder yet\./)
  const useSaved = collectElements(tree).find((node) => node.type === 'button' && collectText(node).includes('Use last grouping'))
  assert.equal(useSaved.props.disabled, true)
})

test('settings dialog exposes editable numeric fields for every grouping tier', () => {
  const { definition, fakeReact } = loadFactory()
  const { normalizeGroupingTiers, normalizeFaceGrouping } = definition.factory(() => fakeReact).__helpers
  const tree = renderComponent('SettingsDialog', {
    prefs: {
      previewEdge: 1280, previewWorkers: 4, hqWorkers: 2, previewCacheSize: 80,
      groupingTiers: normalizeGroupingTiers(undefined), aiBatchSize: 64,
    },
    status: null, onClose() {}, onSave() {}, onRefreshStatus() {},
  })
  const text = collectText(tree).join('\n')
  assert.match(text, /Similar-image grouping tiers/)
  for (const label of ['Strict', 'Standard', 'Loose']) assert.ok(text.includes(label))
  assert.doesNotMatch(text, /High \(strict\)|Medium \(standard\)|Low \(loose\)|High is the strictest/)
  assert.match(text, /Default thumbnail cache size; the farthest thumbnails from the viewport are evicted first\./)
  assert.doesNotMatch(text, /Default 80;/)
  assert.match(text, /strictest tier and Loose the loosest/)
  const inputs = collectElements(tree).filter((node) => node.type === 'input')
  const field = (tier, name) => inputs.find((node) => node.props['aria-label'] === `${tier} ${name}`)
  assert.equal(field('Strict', 'dHash threshold').props.value, '18')
  assert.equal(field('Standard', 'dHash threshold').props.value, '25')
  assert.equal(field('Standard', 'aHash threshold').props.value, '30')
  assert.equal(field('Standard', 'Aspect tolerance (%)').props.value, '10')
  assert.equal(field('Standard', 'Correlation minimum').props.value, '0.5')
  assert.equal(field('Loose', 'dHash threshold').props.value, '35')
  assert.equal(inputs.find((node) => node.props['aria-label'] === 'Images per comparison').props.value, '64')
  assert.match(field('Strict', 'dHash threshold').props.title, /dHash threshold \(0–64\).*differing bits/)
  assert.match(field('Standard', 'aHash threshold').props.title, /aHash threshold \(0–64\).*average brightness.*differing bits/)
  assert.match(field('Standard', 'Aspect tolerance (%)').props.title, /Aspect tolerance \(0–100%\).*aspect ratios/)
  assert.match(field('Loose', 'Correlation minimum').props.title, /Correlation minimum \(0–1\).*Pearson correlation/)
  assert.match(text, /shown and changed only in global Settings/)
  assert.match(text, /ArcFace face recognition/)
  assert.match(text, /Body ReID & continuous-shot filling/)
  assert.equal(inputs.find((node) => node.props['aria-label'] === 'ArcFace match threshold').props.value, '0.45')
  assert.equal(inputs.find((node) => node.props['aria-label'] === 'ArcFace detection score').props.value, '0.55')
  assert.equal(inputs.find((node) => node.props['aria-label'] === 'Minimum face size (px)').props.value, '32')
  assert.equal(inputs.find((node) => node.props['aria-label'] === 'Body ReID match threshold').props.value, '0.65')
  assert.equal(inputs.find((node) => node.props['aria-label'] === 'Body detection score').props.value, '0.45')
  assert.equal(inputs.find((node) => node.props['aria-label'] === 'Max continuous-shot gap (photos)').props.value, '5')
  assert.equal(inputs.find((node) => node.props['aria-label'] === 'Continuity appearance threshold').props.value, '0.5')
  assert.match(inputs.find((node) => node.props['aria-label'] === 'ArcFace match threshold').props.title, /ArcFace match threshold \(0–1\).*cosine similarity/)
  assert.match(inputs.find((node) => node.props['aria-label'] === 'Body ReID match threshold').props.title, /Body ReID match threshold \(0–1\).*clothing and body appearance/)
  assert.match(inputs.find((node) => node.props['aria-label'] === 'Continuity appearance threshold').props.title, /Continuity appearance threshold \(0–1\).*intermediate back views/)
  assert.ok(inputs.filter((node) => node.props.type === 'checkbox').some((node) => node.props.checked === true))
})

test('image sort and format preferences normalize and stay wired to the listing API', () => {
  const { definition, fakeReact } = loadFactory()
  const helpers = definition.factory(() => fakeReact).__helpers
  assert.equal(helpers.normalizeImageSort('exif'), 'exif')
  assert.equal(helpers.normalizeImageSort('size'), 'size')
  assert.equal(helpers.normalizeImageSort('mtime'), 'mtime')
  assert.equal(helpers.normalizeImageSort('unknown'), 'name')
  assert.deepEqual(helpers.normalizeImageFormats(undefined), { raw: true, jpg: true, png: true, other: true })
  assert.deepEqual(helpers.normalizeImageFormats({ raw: false, jpg: true, png: false, other: false }), {
    raw: false, jpg: true, png: false, other: false,
  })
  assert.deepEqual(helpers.normalizeImageFormats({ raw: false, jpg: false, png: false, other: false }), {
    raw: true, jpg: true, png: true, other: true,
  }, 'a corrupted empty selection restores the safe all-formats default')
  assert.deepEqual(helpers.imageListingOptions({
    imageSort: 'mtime', imageFormats: { raw: true, jpg: false, png: true, other: false },
  }), { sort: 'mtime', formats: ['raw', 'png'] })
  assert.match(source, /imageSort: normalizeImageSort\(parsed\.imageSort\),\s*imageFormats: normalizeImageFormats\(parsed\.imageFormats\)/)
  assert.match(source, /merged\.prefsVersion = 6/)
  assert.match(source, /api\('\/list', \{ body: \{ folder: text, \.\.\.imageListingOptions\(prefsRef\.current\) \} \}\)/)
  assert.match(source, /api\('\/list', \{ body: \{ folder: current, \.\.\.imageListingOptions\(prefsRef\.current\) \} \}\)/)
  assert.match(source, /api\('\/match', \{ body: \{ folder: folderRef\.current, query: nameQuery, formats: imageListingOptions\(prefsRef\.current\)\.formats \} \}\)/)
  assert.match(source, /if \(changed && folderRef\.current\) void refreshFolder\(\)/)
})

test('global settings place sort and format choices above thumbnail max edge and save checked formats', () => {
  const { definition, fakeReact } = loadFactory()
  const { normalizeGroupingTiers, normalizeFaceGrouping } = definition.factory(() => fakeReact).__helpers
  let saved = null
  const renderer = createInteractiveRenderer('SettingsDialog', {
    prefs: {
      previewEdge: 1280, previewWorkers: 4, hqWorkers: 2, previewCacheSize: 80, loadAllThumbnails: false,
      exportFormat: 'jpg', exportMaxMB: '', exportLongEdge: '', aiBatchSize: 50,
      groupingTiers: normalizeGroupingTiers(undefined), faceGrouping: normalizeFaceGrouping(undefined),
      imageSort: 'name', imageFormats: { raw: true, jpg: true, png: true, other: true },
    },
    status: null, onClose() {}, onSave(patch) { saved = patch }, onRefreshStatus() {},
  })
  let tree = renderer.render()
  const text = collectText(tree).join('\n')
  assert.ok(text.indexOf('Image sort order') < text.indexOf('Thumbnail max edge'), 'sort choice must be above thumbnail max edge')
  assert.ok(text.indexOf('File formats') < text.indexOf('Thumbnail max edge'), 'format choices must be above thumbnail max edge')
  const elements = collectElements(tree)
  const sortSelect = elements.find((node) => node.type === 'select' && node.props['aria-label'] === 'Image sort order')
  assert.ok(sortSelect)
  assert.deepEqual(collectElements(sortSelect).filter((node) => node.type === 'option').map((node) => collectText(node).join('')), [
    'Sort by filename', 'Sort by EXIF time', 'Sort by file modified time', 'Sort by file size',
  ])
  let boxes = elements.filter((node) => node.type === 'input' && node.props.type === 'checkbox'
    && ['RAW', 'JPG', 'PNG', 'Other'].includes(node.props['aria-label']))
  assert.deepEqual(boxes.map((node) => node.props['aria-label']), ['RAW', 'JPG', 'PNG', 'Other'])
  assert.ok(boxes.every((node) => node.props.checked === true))
  assert.match(text, /Filenames sort A→Z; EXIF and file-modified times sort oldest to newest; file sizes sort smallest to largest\./)
  assert.match(text, /Other covers BMP, GIF, TIFF and WebP\./)

  sortSelect.props.onChange({ target: { value: 'exif' } })
  tree = renderer.render()
  boxes = collectElements(tree).filter((node) => node.type === 'input' && node.props.type === 'checkbox'
    && ['RAW', 'JPG', 'PNG', 'Other'].includes(node.props['aria-label']))
  boxes.find((node) => node.props['aria-label'] === 'RAW').props.onChange({ target: { checked: false } })
  boxes.find((node) => node.props['aria-label'] === 'PNG').props.onChange({ target: { checked: false } })
  tree = renderer.render()
  const save = collectElements(tree).find((node) => node.type === 'button' && collectText(node).includes('Save settings'))
  save.props.onClick()
  assert.equal(saved.imageSort, 'exif')
  assert.deepEqual(saved.imageFormats, { raw: false, jpg: true, png: false, other: true })
})

test('global settings refuse to save when every image format is unchecked', () => {
  const { definition, fakeReact } = loadFactory()
  const { normalizeGroupingTiers, normalizeFaceGrouping } = definition.factory(() => fakeReact).__helpers
  let saved = null
  const renderer = createInteractiveRenderer('SettingsDialog', {
    prefs: {
      previewEdge: 1280, previewWorkers: 4, hqWorkers: 2, previewCacheSize: 80, loadAllThumbnails: false,
      exportFormat: 'jpg', exportMaxMB: '', exportLongEdge: '', aiBatchSize: 50,
      groupingTiers: normalizeGroupingTiers(undefined), faceGrouping: normalizeFaceGrouping(undefined),
      imageSort: 'name', imageFormats: { raw: true, jpg: true, png: true, other: true },
    },
    status: null, onClose() {}, onSave(patch) { saved = patch }, onRefreshStatus() {},
  })
  let tree = renderer.render()
  const elements = collectElements(tree)
  for (const label of ['RAW', 'JPG', 'PNG', 'Other']) {
    const box = elements.find((node) => node.type === 'input' && node.props['aria-label'] === label)
    box.props.onChange({ target: { checked: false } })
  }
  tree = renderer.render()
  collectElements(tree).find((node) => node.type === 'button' && collectText(node).includes('Save settings')).props.onClick()
  assert.equal(saved, null)
  assert.match(source, /if \(selectedImageFormats\.length === 0\) \{ setError\(tr\('至少选择一种图片格式。'\)\); return \}/)
})

test('face grouping defaults and normalization stay in sync with the host limits', () => {
  const { definition, fakeReact } = loadFactory()
  const { normalizeFaceGrouping } = definition.factory(() => fakeReact).__helpers
  assert.deepEqual(normalizeFaceGrouping(undefined), {
    faceThreshold: 0.45, faceDetScore: 0.55, minFaceSize: 32,
    bodyEnabled: true, bodyReidThreshold: 0.65, bodyDetScore: 0.45,
    continuityEnabled: true, continuityMaxGap: 5, continuityThreshold: 0.50,
  })
  assert.deepEqual(normalizeFaceGrouping({
    faceThreshold: 0.6, faceDetScore: 0.7, minFaceSize: 48, bodyEnabled: false,
    bodyReidThreshold: 0.7, bodyDetScore: 0.5, continuityEnabled: false, continuityMaxGap: 9, continuityThreshold: 0.4,
  }), {
    faceThreshold: 0.6, faceDetScore: 0.7, minFaceSize: 48, bodyEnabled: false,
    bodyReidThreshold: 0.7, bodyDetScore: 0.5, continuityEnabled: false, continuityMaxGap: 9, continuityThreshold: 0.4,
  })
  const invalid = normalizeFaceGrouping({
    faceThreshold: 3, faceDetScore: -1, minFaceSize: 2, bodyEnabled: 'yes',
    bodyReidThreshold: 2, bodyDetScore: 2, continuityEnabled: 1, continuityMaxGap: 0, continuityThreshold: 5,
  })
  assert.equal(invalid.faceThreshold, 0.45)
  assert.equal(invalid.faceDetScore, 0.55)
  assert.equal(invalid.minFaceSize, 32)
  assert.equal(invalid.bodyEnabled, true)
  assert.equal(invalid.continuityMaxGap, 5)
  assert.equal(invalid.continuityThreshold, 0.50)
})

test('image grouping dialog has People and Similar tabs and renders clickable person cards', () => {
  const { definition, fakeReact } = loadFactory()
  const { normalizeGroupingTiers, normalizeFaceGrouping } = definition.factory(() => fakeReact).__helpers
  let picked = null
  const tree = renderComponent('GroupingDialog', {
    folder: 'C:/photos', imageCount: 6, savedGroupCount: 0, selectedTier: 'standard',
    tiers: normalizeGroupingTiers(undefined), faceParams: normalizeFaceGrouping(undefined),
    faceStatus: { available: true, missingDependencies: [], missingModels: [] },
    faceResult: {
      params: normalizeFaceGrouping(undefined),
      stats: { peopleCount: 2, photosWithPeople: 5, provisionalCount: 1, continuityAssignments: 2 },
      groups: [
        {
          id: 'person-01', name: 'Alice', provisional: false, photos: ['1.jpg', '2.jpg', '3.jpg'],
          evidence: { '1.jpg': { methods: ['face'], score: .9 }, '2.jpg': { methods: ['continuity'], score: .6 }, '3.jpg': { methods: ['body'], score: .8 } },
          cover: { name: '1.jpg', kind: 'face' },
        },
        { id: 'person-02', name: 'Back view', provisional: true, photos: ['4.jpg'], evidence: { '4.jpg': { methods: ['body'], score: .8 } }, cover: { name: '4.jpg', kind: 'body' } },
      ],
    },
    onClose() {}, onUseSaved() {}, onRegroup() {}, onOpenSettings() {}, onStartPeople() {},
    onSelectPerson(names) { picked = names },
  })
  const text = collectText(tree).join('\n')
  assert.match(text, /People/)
  assert.match(text, /Similar images/)
  assert.match(text, /Local ArcFace and body ReID are ready\./)
  assert.match(text, /Alice/)
  assert.match(text, /3 photos/)
  assert.match(text, /Includes continuous-shot inference/)
  assert.match(text, /Back view only \/ no face/)
  assert.match(text, /Found 2 people across 5 photos\./)
  assert.match(text, /Continuous-shot inference filled 2 photos\./)
  const buttons = collectElements(tree).filter((node) => node.type === 'button')
  const start = buttons.find((node) => collectText(node).includes('Start people grouping'))
  const settings = buttons.find((node) => collectText(node).join('').includes('Adjust recognition settings'))
  const alice = buttons.find((node) => collectText(node).includes('Alice'))
  assert.equal(start.props.disabled, false)
  assert.equal(typeof settings.props.onClick, 'function')
  alice.props.onClick()
  assert.deepEqual(picked, ['1.jpg', '2.jpg', '3.jpg'])
  const tabs = buttons.filter((node) => node.props.role === 'tab')
  assert.deepEqual(tabs.map((node) => collectText(node).join('')), ['People', 'Similar images'])
  assert.equal(tabs[0].props['aria-selected'], true)
  assert.equal(tabs[1].props['aria-selected'], false)
})

test('people grouping is disabled with actionable runtime details until ArcFace and ReID are installed', () => {
  const { definition, fakeReact } = loadFactory()
  const { normalizeGroupingTiers, normalizeFaceGrouping } = definition.factory(() => fakeReact).__helpers
  const tree = renderComponent('GroupingDialog', {
    imageCount: 1, savedGroupCount: 0, selectedTier: 'standard', tiers: normalizeGroupingTiers(undefined),
    faceParams: normalizeFaceGrouping(undefined),
    faceStatus: { available: false, missingDependencies: ['onnxruntime'], missingModels: ['openvino/person-reidentification-retail-0270.onnx'], modelDir: 'C:/models' },
    onClose() {}, onUseSaved() {}, onRegroup() {}, onOpenSettings() {}, onStartPeople() {}, onSelectPerson() {},
  })
  const text = collectText(tree).join('\n')
  assert.match(text, /The people grouping runtime is not ready\./)
  assert.match(text, /Missing: onnxruntime、openvino\/person-reidentification-retail-0270\.onnx/)
  assert.match(text, /Model directory: C:\/models/)
  const start = collectElements(tree).find((node) => node.type === 'button' && collectText(node).includes('Start people grouping'))
  assert.equal(start.props.disabled, true)
})

test('AI selection dialog hides batch size, uses the global value, and uploads only selected images', async () => {
  const groups = [
    ['g1_a.jpg', 'g1_b.jpg'], ['g2_a.jpg', 'g2_b.jpg'],
    ['g3_a.jpg', 'g3_b.jpg'], ['g4_a.jpg', 'g4_b.jpg'],
  ]
  const images = groups.flat().map((name) => ({ name }))
  const selectedNames = ['g1_a.jpg', 'g1_b.jpg', 'g2_a.jpg', 'g3_a.jpg']
  const payloads = []
  const onStart = async (payload) => { payloads.push(payload); return true }
  const tree = renderComponent('AiSelectionDialog', {
    images, groups, selectedNames, defaultBatchSize: 73, onClose() {}, onStart,
  })
  const inputs = collectElements(tree).filter((node) => node.type === 'input')
  assert.equal(inputs.some((node) => node.props['aria-label'] === 'Images per comparison'), false)
  const text = collectText(tree).join('\n')
  assert.doesNotMatch(text, /Images per comparison/)
  assert.match(text, /only the 4 selected images will be used for AI selection \(4 candidates/)
  const pick = inputs.find((node) => node.props['aria-label'] === 'Images to select (defaults to selected group count)')
  assert.equal(pick.props.value, '3', 'four selected images cover three groups, so the default is three')
  const start = collectElements(tree).find((node) => node.type === 'button' && collectText(node).includes('Start auto selection'))
  await start.props.onClick()
  assert.deepEqual(payloads[0], {
    batchSize: 73, pickCount: 3, includeSameName: false, useHdImages: false, files: selectedNames,
  })

  const allTree = renderComponent('AiSelectionDialog', {
    images, groups, selectedNames: [], defaultBatchSize: 73, onClose() {}, onStart,
  })
  const allText = collectText(allTree).join('\n')
  assert.match(allText, /all images in the current folder will be used for AI selection \(8 candidates/)
  const allPick = collectElements(allTree).find((node) => node.type === 'input' && node.props['aria-label'] === 'Images to select (defaults to selected group count)')
  assert.equal(allPick.props.value, '4')
  const allStart = collectElements(allTree).find((node) => node.type === 'button' && collectText(node).includes('Start auto selection'))
  await allStart.props.onClick()
  assert.deepEqual(payloads[1], { batchSize: 73, pickCount: 4, includeSameName: false, useHdImages: false })
  assert.equal('files' in payloads[1], false)

  const dialogAt = source.indexOf('function AiSelectionDialog(')
  const dialogEnd = source.indexOf('function AiSelectionProgressDialog(', dialogAt)
  assert.ok(dialogAt >= 0 && dialogEnd > dialogAt)
  const dialogSource = source.slice(dialogAt, dialogEnd)
  assert.doesNotMatch(dialogSource, /tr\('单次对比的图片数量'\)/)
  assert.match(dialogSource, /tr\('需要选中的图片数量（默认为选中组数）'\)/)
  assert.match(dialogSource, /if \(plan\.selectedOnly\) payload\.files = plan\.names/)
  assert.match(dialogSource, /tr\('加载上次选图结果'\)/)
  assert.match(dialogSource, /tr\('开始自动选图'\)/)
  assert.doesNotMatch(source, /tr\('开始AI选图'\)/)
  assert.match(source, /defaultBatchSize: prefs\.aiBatchSize/)
  assert.match(source, /selectedNames: Array\.from\(selected\)/)
  assert.match(source, /savedAiCount: aiSelectPhoto\.length/)
  assert.match(source, /onLoadSaved: loadLastAiSelection/)
  assert.match(source, /const applyAiSelection = useCallback\(\(names\) =>/)
  assert.match(source, /setAiSelectPhoto\(chosen\)/)
  assert.doesNotMatch(source, /similar_group_image\.json/)
  assert.match(source, /dsh-photo-view-and-selector-output\.json/)
})

test('AI selection dialog offers load-last-result beside cancel and disables it when nothing is saved', async () => {
  const images = [{ name: 'a.jpg' }, { name: 'b.jpg' }, { name: 'c.jpg' }]
  const loaded = []
  const tree = renderComponent('AiSelectionDialog', {
    images, groups: [], selectedNames: [], defaultBatchSize: 50, savedAiCount: 3,
    onClose() {}, onStart() {}, onLoadSaved() { loaded.push('loaded') },
  })
  const buttons = collectElements(tree).filter((node) => node.type === 'button')
  assert.equal(buttons[0].props.children, 'Cancel')
  assert.ok(collectText(buttons[1]).join('').endsWith('Load last selection result'))
  assert.equal(buttons[2].props.children, 'Start auto selection')
  const load = buttons[1]
  assert.equal(load.props.disabled, false)
  assert.match(load.props.title, /last automatic selection result saved in the output file/)
  load.props.onClick()
  assert.deepEqual(loaded, ['loaded'])

  const empty = renderComponent('AiSelectionDialog', {
    images, groups: [], selectedNames: [], defaultBatchSize: 50, savedAiCount: 0, onClose() {}, onStart() {},
  })
  const emptyLoad = collectElements(empty).find((node) => node.type === 'button' && collectText(node).includes('Load last selection result'))
  assert.equal(emptyLoad.props.disabled, true)
  assert.match(emptyLoad.props.title, /no previous selection result to load/i)
})

test('loading the saved AI selection restores AiSelectPhoto into the workbench selection', () => {
  const applyAt = source.indexOf('const applyAiSelection = useCallback(')
  const loadAt = source.indexOf('const loadLastAiSelection = useCallback(', applyAt)
  const nextAt = source.indexOf('const submitMatch = useCallback(', loadAt)
  assert.ok(applyAt >= 0 && loadAt > applyAt && nextAt > loadAt)
  const applySource = source.slice(applyAt, loadAt)
  const loadSource = source.slice(loadAt, nextAt)
  assert.match(applySource, /const next = new Set\(chosen\)/)
  assert.match(applySource, /setSelected\(next\)/)
  assert.match(applySource, /selectedRef\.current = next/)
  assert.match(applySource, /setAiSelectPhoto\(chosen\)/)
  assert.match(loadSource, /api\('\/groups\?folder=' \+ encodeURIComponent\(folderRef\.current\)\)/)
  assert.match(loadSource, /aiSelectPhotoRef\.current/)
  assert.match(loadSource, /applyAiSelection\(saved\)/)
  assert.match(loadSource, /setModal\(null\)/)
  assert.match(source, /const savedAiSelection = data\.grouping && Array\.isArray\(data\.grouping\.AiSelectPhoto\)/)
  assert.match(source, /applyAiSelection\(result\.selected\)/)
})

test('copy and move to new filter actions advertise the current-folder-prefixed destination', () => {
  assert.match(source, /tr\('复制到新筛选（新建 当前文件夹名_筛选_XX 文件夹）'\)/)
  assert.match(source, /tr\('移动到新筛选（新建 当前文件夹名_筛选_XX 文件夹）'\)/)
  assert.doesNotMatch(source, /新建 筛选_XX/)
})

test('single-image export defaults its output folder to the current image folder, not the last export folder', () => {
  const start = source.indexOf('function SingleExportDialog(')
  const end = source.indexOf('\n    function ', start + 20)
  assert.ok(start >= 0 && end > start)
  const dialogSource = source.slice(start, end)
  assert.match(dialogSource, /const \[outDir, setOutDir\] = useState\(folder\)/)
  assert.match(dialogSource, /setOutDir\(folder\)/)
  assert.doesNotMatch(dialogSource, /prefs\.lastOutputDir/)
})

test('batch image adjust export defaults its output folder to the currently opened folder, not the last export folder', () => {
  const start = source.indexOf('function BatchExportDialog(')
  const end = source.indexOf('\n    function ', start + 20)
  assert.ok(start >= 0 && end > start)
  const dialogSource = source.slice(start, end)
  assert.match(dialogSource, /const \[outDir, setOutDir\] = useState\(folder\)/)
  assert.doesNotMatch(dialogSource, /prefs\.lastOutputDir/)
  const tree = renderComponent('BatchExportDialog', {
    folder: 'D:\\Photos\\Current', files: ['a.jpg'],
    prefs: { exportFormat: 'jpg', exportMaxMB: '', exportLongEdge: '', lastOutputDir: 'D:\\Photos\\Previous' },
    onClose() {}, onStart() {}, onPickDirectory() {},
  })
  const input = collectElements(tree).find((node) => node.type === 'input' && node.props['aria-label'] === 'Output folder')
  assert.equal(input.props.value, 'D:\\Photos\\Current')
})
