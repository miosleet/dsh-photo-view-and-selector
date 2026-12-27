// 选片助手宿主服务：目录扫描、选择规则、文件搬运、后台任务与图像缓存。
// 图像解码/导出由同目录的 view_and_selector.py 完成（Pillow，RAW 另需 rawpy）。

import { spawn, spawnSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { constants as fsConstants, createReadStream, existsSync, mkdirSync, openSync, closeSync, unlinkSync, statSync } from 'node:fs'
import { access, copyFile, link, lstat, mkdir, readdir, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const API_PREFIX = '/photo-view-and-selector/api'
export const MUTATION_HEADER = 'x-photo-view-and-selector'
export const GROUP_FILE_NAME = 'dsh-photo-view-and-selector-output.json'
export const LEGACY_GROUP_FILE_NAME = 'similar_group_image.json'
export const AI_SELECTION_KEY = 'AiSelectPhoto'
export const FACE_GROUPING_KEY = 'FaceGroups'

export const RAW_EXTS = new Set([
  '.arw', '.cr2', '.cr3', '.nef', '.nrw', '.dng', '.raf', '.rw2',
  '.orf', '.pef', '.sr2', '.srf', '.3fr', '.erf', '.kdc', '.mrw',
  '.raw', '.rwl', '.x3f', '.iiq', '.mos', '.mef', '.ari',
])
export const COMMON_EXTS = new Set(['.jpg', '.jpeg', '.png', '.bmp', '.gif', '.tif', '.tiff', '.webp'])
export const IMAGE_EXTS = new Set([...RAW_EXTS, ...COMMON_EXTS])
export const IMAGE_SORT_MODES = ['name', 'exif', 'mtime', 'size']
export const IMAGE_FORMAT_IDS = ['raw', 'jpg', 'png', 'other']

const CACHE_VERSION = 'v3'
const MAX_BODY_BYTES = 2 * 1024 * 1024
const DEFAULT_THUMB_EDGE = 1280

function imageFormatId(ext) {
  if (RAW_EXTS.has(ext)) return 'raw'
  if (ext === '.jpg' || ext === '.jpeg') return 'jpg'
  if (ext === '.png') return 'png'
  return 'other'
}

export function normalizeImageSortMode(value) {
  return IMAGE_SORT_MODES.includes(value) ? value : 'name'
}

export function normalizeImageFormatFilters(value) {
  if (value === undefined || value === null) return new Set(IMAGE_FORMAT_IDS)
  const requested = Array.isArray(value)
    ? value
    : (typeof value === 'object' ? Object.keys(value).filter((key) => value[key] === true) : [])
  return new Set(IMAGE_FORMAT_IDS.filter((id) => requested.includes(id)))
}

function compareImageNames(left, right) {
  const la = left.name.toLowerCase()
  const lb = right.name.toLowerCase()
  if (la < lb) return -1
  if (la > lb) return 1
  return left.name < right.name ? -1 : left.name > right.name ? 1 : 0
}

function compareImageRows(mode, captureTimes) {
  return (left, right) => {
    let order = 0
    if (mode === 'mtime') order = left.mtimeMs - right.mtimeMs
    else if (mode === 'size') order = left.size - right.size
    else if (mode === 'exif') {
      const lt = captureTimes.get(left.name)
      const rt = captureTimes.get(right.name)
      order = (Number.isFinite(lt) ? lt : left.mtimeMs) - (Number.isFinite(rt) ? rt : right.mtimeMs)
    }
    return order || compareImageNames(left, right)
  }
}

function errorWithCode(message, code) {
  const error = new Error(message)
  if (code) error.code = code
  return error
}

function abortError() {
  const error = new Error('已取消')
  error.name = 'AbortError'
  return error
}

function filterFolderName(folder, number) {
  const prefix = path.basename(folder) || '当前文件夹'
  return `${prefix}_筛选_${String(number).padStart(2, '0')}`
}

class Semaphore {
  constructor(limit) {
    this.limit = limit
    this.active = 0
    this.queue = []
  }

  acquire(signal) {
    if (signal?.aborted) return Promise.reject(abortError())
    if (this.active < this.limit) {
      this.active += 1
      return Promise.resolve(this._releaser())
    }
    return new Promise((resolve, reject) => {
      const waiter = { resolve, reject, signal, onAbort: null }
      if (signal) {
        waiter.onAbort = () => {
          const index = this.queue.indexOf(waiter)
          if (index >= 0) this.queue.splice(index, 1)
          reject(abortError())
        }
        signal.addEventListener('abort', waiter.onAbort, { once: true })
      }
      waiter.resolve = (release) => {
        if (signal && waiter.onAbort) signal.removeEventListener('abort', waiter.onAbort)
        resolve(release)
      }
      this.queue.push(waiter)
    })
  }

  _releaser() {
    let released = false
    return () => {
      if (released) return
      released = true
      this.active = Math.max(0, this.active - 1)
      while (this.active < this.limit && this.queue.length > 0) {
        const waiter = this.queue.shift()
        if (waiter.signal?.aborted) {
          waiter.reject(abortError())
          continue
        }
        this.active += 1
        waiter.resolve(this._releaser())
      }
    }
  }
}

function awaitWithAbort(promise, signal) {
  if (!signal) return promise
  if (signal.aborted) return Promise.reject(abortError())
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      signal.removeEventListener('abort', onAbort)
      reject(abortError())
    }
    signal.addEventListener('abort', onAbort, { once: true })
    promise.then(
      (value) => { signal.removeEventListener('abort', onAbort); resolve(value) },
      (error) => { signal.removeEventListener('abort', onAbort); reject(error) },
    )
  })
}

function messageOf(error) {
  return error && typeof error.message === 'string' ? error.message : String(error)
}

function expandHome(value) {
  const text = String(value ?? '').trim()
  if (text === '~') return os.homedir()
  if (text.startsWith('~/') || text.startsWith('~\\')) return path.join(os.homedir(), text.slice(2))
  return text
}

function samePath(left, right) {
  const a = path.resolve(left)
  const b = path.resolve(right)
  return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b
}

function nowStamp() {
  const d = new Date()
  const pad = (n, w = 2) => String(n).padStart(w, '0')
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`
}

function sanitizeStem(value, ext = '') {
  let stem = String(value ?? '').trim()
  if (ext && stem.toLowerCase().endsWith(ext.toLowerCase())) stem = stem.slice(0, -ext.length)
  if (!stem) throw errorWithCode('请输入输出文件名', 'INVALID_NAME')
  if (/[\\/:*?"<>|]/.test(stem)) {
    throw errorWithCode('文件名不能包含 \\ / : * ? " < > | 字符', 'INVALID_NAME')
  }
  if (stem === '.' || stem === '..') throw errorWithCode('文件名无效', 'INVALID_NAME')
  return stem
}

function parsePositiveInt(value, label, { max = 100000 } = {}) {
  const number = Number(value)
  if (!Number.isInteger(number) || number < 1 || number > max) {
    throw errorWithCode(`${label}必须为 1–${max} 的整数`, 'INVALID_ARGUMENT')
  }
  return number
}

function parseNonNegativeInt(value, label, { max = 100000 } = {}) {
  const number = Number(value)
  if (!Number.isInteger(number) || number < 0 || number > max) {
    throw errorWithCode(`${label}必须为 0–${max} 的整数`, 'INVALID_ARGUMENT')
  }
  return number
}

function parseMaxBytes(value) {
  if (value === undefined || value === null || value === '') return undefined
  const megabytes = Number(value)
  if (!Number.isFinite(megabytes) || megabytes <= 0) {
    throw errorWithCode('文件大小请输入正数（MB）', 'INVALID_ARGUMENT')
  }
  const bytes = Math.round(megabytes * 1024 * 1024)
  if (bytes < 1) throw errorWithCode('文件大小过小', 'INVALID_ARGUMENT')
  return bytes
}

const AI_DEFAULT_BATCH_SIZE = 50
const AI_DEFAULT_UNGROUPED_PICK_COUNT = 10
const AI_MAX_BATCH_SIZE = 600
const AI_HD_IMAGE_EDGE = 1600
const AI_LOW_IMAGE_EDGE = 512
const GROUPING_DEFAULTS = {
  dThreshold: 25,
  aThreshold: 30,
  aspectTolerance: 0.10,
  correlationThreshold: 0.50,
}
export const FACE_GROUPING_DEFAULTS = {
  faceThreshold: 0.45,
  faceDetScore: 0.55,
  minFaceSize: 32,
  bodyEnabled: true,
  bodyReidThreshold: 0.65,
  bodyDetScore: 0.45,
  continuityEnabled: true,
  continuityMaxGap: 5,
  continuityThreshold: 0.50,
}

function parseGroupingOptions(args = {}) {
  const dThreshold = parseNonNegativeInt(args.dThreshold ?? GROUPING_DEFAULTS.dThreshold, 'dHash 阈值', { max: 64 })
  const aThreshold = parseNonNegativeInt(args.aThreshold ?? GROUPING_DEFAULTS.aThreshold, 'aHash 阈值', { max: 64 })
  const aspectTolerance = Number(args.aspectTolerance ?? GROUPING_DEFAULTS.aspectTolerance)
  const correlationThreshold = Number(args.correlationThreshold ?? GROUPING_DEFAULTS.correlationThreshold)
  if (!Number.isFinite(aspectTolerance) || aspectTolerance < 0 || aspectTolerance > 1) {
    throw errorWithCode('宽高比容差必须在 0–1 之间', 'INVALID_ARGUMENT')
  }
  if (!Number.isFinite(correlationThreshold) || correlationThreshold < 0 || correlationThreshold > 1) {
    throw errorWithCode('相关系数下限必须在 0–1 之间', 'INVALID_ARGUMENT')
  }
  return { dThreshold, aThreshold, aspectTolerance, correlationThreshold }
}

export function parseFaceGroupingParams(args = {}) {
  const ratio = (name, label) => {
    const value = Number(args[name] ?? FACE_GROUPING_DEFAULTS[name])
    if (!Number.isFinite(value) || value < 0 || value > 1) {
      throw errorWithCode(`${label}必须在 0–1 之间`, 'INVALID_ARGUMENT')
    }
    return value
  }
  const boolean = (name) => typeof args[name] === 'boolean' ? args[name] : FACE_GROUPING_DEFAULTS[name]
  const minFaceSize = Number(args.minFaceSize ?? FACE_GROUPING_DEFAULTS.minFaceSize)
  if (!Number.isInteger(minFaceSize) || minFaceSize < 8 || minFaceSize > 1024) {
    throw errorWithCode('最小人脸尺寸必须为 8–1024 的整数', 'INVALID_ARGUMENT')
  }
  const continuityMaxGap = Number(args.continuityMaxGap ?? FACE_GROUPING_DEFAULTS.continuityMaxGap)
  if (!Number.isInteger(continuityMaxGap) || continuityMaxGap < 1 || continuityMaxGap > 100) {
    throw errorWithCode('连续拍摄最大间隔必须为 1–100 的整数', 'INVALID_ARGUMENT')
  }
  return {
    faceThreshold: ratio('faceThreshold', 'ArcFace 人脸匹配阈值'),
    faceDetScore: ratio('faceDetScore', 'ArcFace 人脸检测最低置信度'),
    minFaceSize,
    bodyEnabled: boolean('bodyEnabled'),
    bodyReidThreshold: ratio('bodyReidThreshold', '人体 ReID 匹配阈值'),
    bodyDetScore: ratio('bodyDetScore', '人体检测最低置信度'),
    continuityEnabled: boolean('continuityEnabled'),
    continuityMaxGap,
    continuityThreshold: ratio('continuityThreshold', '连续补全人体外观阈值'),
  }
}

export function sanitizeFaceGroups(raw, allowedNames = null) {
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.groups)) return null
  const groups = []
  for (const entry of raw.groups) {
    if (!entry || typeof entry !== 'object') continue
    const seen = new Set()
    const photos = []
    for (const value of (Array.isArray(entry.photos) ? entry.photos : [])) {
      if (typeof value !== 'string' || !value || value.includes('/') || value.includes('\\')) continue
      if (allowedNames && !allowedNames.has(value)) continue
      if (seen.has(value)) continue
      seen.add(value)
      photos.push(value)
    }
    if (photos.length === 0) continue
    const evidence = {}
    for (const name of photos) {
      const record = entry.evidence && entry.evidence[name]
      const methods = record && Array.isArray(record.methods)
        ? record.methods.filter((method) => ['face', 'body', 'continuity'].includes(method))
        : []
      evidence[name] = { methods: [...new Set(methods)], score: Number(record?.score) || 0 }
    }
    const coverName = entry.cover && photos.includes(entry.cover.name) ? entry.cover.name : photos[0]
    groups.push({
      id: typeof entry.id === 'string' ? entry.id : `person-${String(groups.length + 1).padStart(2, '0')}`,
      name: typeof entry.name === 'string' && entry.name ? entry.name : `人物 ${String(groups.length + 1).padStart(2, '0')}`,
      provisional: entry.provisional === true,
      photos,
      evidence,
      cover: { name: coverName, kind: entry.cover?.kind === 'face' || entry.cover?.kind === 'body' ? entry.cover.kind : 'body' },
      faceObservations: Number(entry.faceObservations) || 0,
      bodyObservations: Number(entry.bodyObservations) || 0,
    })
  }
  return {
    version: Number(raw.version) || 1,
    generatedAt: typeof raw.generatedAt === 'string' ? raw.generatedAt : null,
    params: raw.params && typeof raw.params === 'object' ? raw.params : null,
    modelInfo: raw.modelInfo && typeof raw.modelInfo === 'object' ? raw.modelInfo : null,
    groups,
    stats: raw.stats && typeof raw.stats === 'object' ? raw.stats : null,
    continuity: Array.isArray(raw.continuity) ? raw.continuity : [],
    failed: Array.isArray(raw.failed) ? raw.failed : [],
  }
}

function aiImageName(item) {
  return typeof item === 'string' ? item : String(item?.name || '')
}

function aiSameNameStem(name) {
  const ext = path.extname(name)
  return name.slice(0, name.length - ext.length).toLowerCase()
}

function aiImagePreference(name) {
  const ext = path.extname(name).toLowerCase()
  return ext === '.jpg' || ext === '.jpeg' || ext === '.png' ? 0 : 1
}

// 自动选片的请求规划：以分组为不可跨越的边界逐组提交，组内超过单次上限时继续拆批。
// 关闭“包含同名图片”时，每个去后缀的同名文件只保留优先级最高的一张（JPG/PNG 优先）。
export function buildAiSelectionPlan(images, groups, options = {}) {
  const rawNames = (Array.isArray(images) ? images : []).map(aiImageName).filter(Boolean)
  const names = [...new Set(rawNames)]
  const selectedNames = new Set((Array.isArray(options.selectedNames) ? options.selectedNames : []).map(String).filter(Boolean))
  const selectedOnly = selectedNames.size > 0
  const scopedNames = selectedOnly ? names.filter((name) => selectedNames.has(name)) : names
  const batchSize = Math.max(1, Math.min(AI_MAX_BATCH_SIZE, Math.trunc(Number(options.batchSize) || AI_DEFAULT_BATCH_SIZE)))
  const includeSameName = options.includeSameName === true
  const allowed = new Set(scopedNames)
  if (!includeSameName) {
    const keep = new Map()
    for (const name of scopedNames) {
      const stem = aiSameNameStem(name)
      const preference = aiImagePreference(name)
      const previous = keep.get(stem)
      if (!previous || preference < previous.preference) keep.set(stem, { name, preference })
    }
    allowed.clear()
    for (const entry of keep.values()) allowed.add(entry.name)
  }
  const kept = scopedNames.filter((name) => allowed.has(name))
  const cleanGroups = []
  const claimed = new Set()
  for (const rawGroup of (Array.isArray(groups) ? groups : [])) {
    const members = Array.isArray(rawGroup) ? rawGroup : (Array.isArray(rawGroup?.images) ? rawGroup.images : [])
    const picked = []
    for (const value of members) {
      const name = String(value || '')
      if (!allowed.has(name) || claimed.has(name)) continue
      claimed.add(name)
      picked.push(name)
    }
    if (picked.length > 0) cleanGroups.push(picked)
  }
  const groupedNames = new Set(cleanGroups.flat())
  const ungrouped = kept.filter((name) => !groupedNames.has(name))
  const batches = []
  if (cleanGroups.length > 0) {
    for (let groupIndex = 0; groupIndex < cleanGroups.length; groupIndex += 1) {
      const members = cleanGroups[groupIndex]
      for (let offset = 0; offset < members.length; offset += batchSize) {
        batches.push({ groupIndex, names: members.slice(offset, offset + batchSize) })
      }
    }
    // 未分组的尾巴自成批次，不会回填前面分组的剩余名额。
    for (let offset = 0; offset < ungrouped.length; offset += batchSize) {
      batches.push({ groupIndex: null, names: ungrouped.slice(offset, offset + batchSize) })
    }
  } else {
    for (let offset = 0; offset < kept.length; offset += batchSize) {
      batches.push({ groupIndex: null, names: kept.slice(offset, offset + batchSize) })
    }
  }
  const groupsCount = cleanGroups.length
  const defaultPickCount = groupsCount > 0
    ? Math.min(groupsCount, kept.length)
    : Math.min(AI_DEFAULT_UNGROUPED_PICK_COUNT, kept.length)
  return {
    names: kept, groups: cleanGroups, batches, total: kept.length, groupsCount,
    grouped: groupsCount > 0, defaultPickCount, batchSize, includeSameName, selectedOnly, inputCount: scopedNames.length,
  }
}

function aiRankingEntries(value) {
  if (Array.isArray(value)) return value
  if (!value || typeof value !== 'object') return null
  for (const key of ['ranking', 'rankings', 'results', 'images', 'items', 'data']) {
    if (Array.isArray(value[key])) return value[key]
  }
  return null
}

export function parseAiRanking(text, allowedNames, limit = 100000) {
  const allowedList = Array.isArray(allowedNames) ? [...new Set(allowedNames.map(String))] : []
  const allowedByLower = new Map(allowedList.map((name) => [name.toLowerCase(), name]))
  const raw = String(text || '').trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/i, '').trim()
  const parse = (candidate) => {
    try { return JSON.parse(candidate) } catch { return undefined }
  }
  let data = parse(raw)
  if (data === undefined) {
    const objectStart = raw.indexOf('{')
    const objectEnd = raw.lastIndexOf('}')
    if (objectStart >= 0 && objectEnd > objectStart) data = parse(raw.slice(objectStart, objectEnd + 1))
  }
  if (data === undefined) {
    const arrayStart = raw.indexOf('[')
    const arrayEnd = raw.lastIndexOf(']')
    if (arrayStart >= 0 && arrayEnd > arrayStart) data = parse(raw.slice(arrayStart, arrayEnd + 1))
  }
  const entries = aiRankingEntries(data)
  const result = []
  const seen = new Set()
  if (entries) {
    for (let index = 0; index < entries.length && result.length < limit; index += 1) {
      const entry = entries[index]
      let rawName
      let score = NaN
      if (typeof entry === 'string') rawName = entry
      else if (entry && typeof entry === 'object') {
        rawName = entry.name ?? entry.filename ?? entry.file ?? entry.image
        score = Number(entry.score ?? entry.rating ?? entry.value)
      }
      if (typeof rawName !== 'string' || !rawName.trim()) continue
      const trimmed = rawName.trim()
      const name = allowedByLower.get(trimmed.toLowerCase()) || allowedByLower.get(path.basename(trimmed).toLowerCase())
      if (!name || seen.has(name)) continue
      seen.add(name)
      if (!Number.isFinite(score)) score = 100 - index
      result.push({ name, score: Math.max(0, Math.min(100, score)) })
    }
  }
  if (result.length === 0) {
    // 有时模型会丢弃 JSON 包装，但仍按优劣列出文件名；按第一次出现的顺序兜底。
    const lower = raw.toLowerCase()
    const positions = []
    for (const name of allowedList) {
      const position = lower.indexOf(name.toLowerCase())
      if (position >= 0) positions.push({ name, position, order: allowedList.indexOf(name) })
    }
    positions.sort((left, right) => left.position - right.position || left.order - right.order)
    for (let index = 0; index < positions.length && index < limit; index += 1) {
      result.push({ name: positions[index].name, score: Math.max(0, 100 - index) })
    }
  }
  if (result.length === 0) throw errorWithCode('AI 返回的内容无法解析为图片排名。', 'AI_INVALID_RESPONSE')
  return result
}

function buildAiRankingPrompt(names, topK) {
  const lines = [
    '你是一名专业的人像摄影选片师。请比较随附的这组照片，从对焦与清晰度（尤其眼睛和面部）、表情与姿态、构图、曝光、遮挡、背景干扰等角度评估，选出最适合保留的照片。',
    `本批共有 ${names.length} 张照片，文件名依次如下（图片将按相同顺序附上）：`,
    ...names.map((name, index) => `${index + 1}. ${name}`),
    `请按从好到差的顺序给出最多前 ${topK} 名，并为每张给出 0 到 100 的整数评分。`,
    '只返回一个合法 JSON 对象，不要 Markdown 代码块、解释或前后缀。格式：',
    '{"ranking":[{"name":"必须与上面的候选文件名完全一致","score":88}]}',
    '不要输出候选名单之外的图片，不要重复文件名。',
  ]
  return lines.join('\n')
}

function normalizeFormat(value) {
  const fmt = String(value || 'jpg').trim().toLowerCase()
  if (fmt === 'jpg' || fmt === 'jpeg') return { format: 'JPEG', ext: '.jpg', key: 'jpg' }
  if (fmt === 'png') return { format: 'PNG', ext: '.png', key: 'png' }
  throw errorWithCode('目标格式只支持 jpg 或 png', 'INVALID_ARGUMENT')
}

function formatFromPython(value) {
  const fmt = String(value || 'JPEG').toUpperCase()
  if (fmt === 'PNG') return { format: 'PNG', ext: '.png', key: 'png' }
  return { format: 'JPEG', ext: '.jpg', key: 'jpg' }
}

async function pathExists(target) {
  try {
    await access(target)
    return true
  } catch (error) {
    return error?.code !== 'ENOENT'
  }
}

async function moveNoReplaceSafe(source, target) {
  // 同卷优先 hard link + unlink：目标处原子拒绝覆盖，且不搬运数据。
  let linked = false
  try {
    await link(source, target)
    linked = true
  } catch (error) {
    if (error?.code === 'EEXIST') throw error
    const fallback = new Set(['EXDEV', 'EPERM', 'EACCES', 'ENOTSUP', 'EINVAL', 'ENOSYS'])
    if (!fallback.has(error?.code)) throw error
  }
  if (!linked) {
    await copyFile(source, target, fsConstants.COPYFILE_EXCL)
  }
  try {
    await unlink(source)
  } catch (error) {
    throw new Error('已复制到目标文件夹，但无法删除源文件：' + messageOf(error))
  }
}

function hashText(value) {
  return createHash('sha256').update(value).digest('hex')
}

function detectMime(bytes) {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg'
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'image/png'
  return 'application/octet-stream'
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(body),
    'x-content-type-options': 'nosniff',
  })
  res.end(body)
}

function readBody(req, limit = MAX_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > limit) {
        reject(errorWithCode('请求体过大', 'BODY_TOO_LARGE'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}

function parseJsonBody(text) {
  try {
    const value = JSON.parse(text)
    if (value === null || typeof value !== 'object' || Array.isArray(value)) {
      throw new Error('请求体必须是 JSON 对象')
    }
    return value
  } catch (error) {
    throw errorWithCode(error.message === '请求体必须是 JSON 对象' ? error.message : '请求体不是 JSON', 'INVALID_JSON')
  }
}

function defaultScriptPath() {
  return path.join(path.dirname(fileURLToPath(import.meta.url)), 'view_and_selector.py')
}

export class ViewAndSelectorService {
  constructor({ pythonPath = '', scriptPath = defaultScriptPath(), logger = console, cacheDir, aiRequest = null } = {}) {
    this.config = { pythonPath: String(pythonPath || '').trim() }
    this.pyScript = scriptPath
    this.logger = logger
    this.aiRequest = typeof aiRequest === 'function' ? aiRequest : null
    this.cacheDir = cacheDir || path.join(os.tmpdir(), 'dsh-photo-view-and-selector-cache')
    this.pythonRuntime = null
    this.pythonInfo = null
    this.pythonPromise = null
    this.pythonError = null
    this.jobs = new Map()
    this.activeJobId = null
    this.cachePending = new Map()
    // 全局解码并发上限：客户端默认 4 个预览并行、2 个完整画质并行；
    // 这里留出余量，同时防止多标签页绕过客户端队列同时拉起过多 Python 进程。
    this.decodeGates = { thumb: new Semaphore(8), image: new Semaphore(4) }
    this.cacheCleaned = false
    this.cacheCleanupPromise = null
  }

  // -------------------------------------------------------------------------
  // Python 运行时
  // -------------------------------------------------------------------------

  pythonCandidates() {
    const list = []
    const seen = new Set()
    const add = (exe, prefixArgs = []) => {
      const key = `${exe}|${prefixArgs.join(' ')}`
      if (!exe || seen.has(key)) return
      seen.add(key)
      list.push({ exe, prefixArgs })
    }
    if (this.config.pythonPath) add(this.config.pythonPath)
    if (process.env.PHOTO_VIEW_AND_SELECTOR_PYTHON) add(process.env.PHOTO_VIEW_AND_SELECTOR_PYTHON)
    add('python')
    add('python3')
    add('py', ['-3'])
    return list
  }

  _probeCandidate(candidate) {
    const check = spawnSync(
      candidate.exe,
      [...candidate.prefixArgs, '-c', 'import sys; import PIL; sys.stdout.write(sys.executable)'],
      { encoding: 'utf8', timeout: 8000, windowsHide: true },
    )
    if (check.error || check.status !== 0) return null
    const executable = String(check.stdout || '').trim()
    if (!executable) return null
    return { exe: executable, prefixArgs: [] }
  }

  async ensurePython() {
    if (this.pythonRuntime) return this.pythonRuntime
    if (this.pythonPromise) return this.pythonPromise
    this.pythonPromise = (async () => {
      this.pythonError = null
      const tried = []
      for (const candidate of this.pythonCandidates()) {
        const resolved = this._probeCandidate(candidate)
        tried.push(candidate.exe)
        if (!resolved) continue
        try {
          const info = await this._runPythonAt(resolved.exe, resolved.prefixArgs, 'probe', {})
          this.pythonRuntime = resolved
          this.pythonInfo = info
          return resolved
        } catch (error) {
          this.pythonError = messageOf(error)
        }
      }
      if (!this.pythonError) {
        this.pythonError = '未找到 Python + Pillow'
      }
      const error = new Error(
        `${this.pythonError}。选片助手需要 Python 3.10+ 和 Pillow；读取 RAW 还需 rawpy（pip install Pillow rawpy）。` +
        '可在插件配置中设置 pythonPath 指向 Python 可执行文件。'
      )
      error.code = 'PYTHON_UNAVAILABLE'
      throw error
    })()
    try {
      return await this.pythonPromise
    } finally {
      this.pythonPromise = null
    }
  }

  _runPythonAt(exe, prefixArgs, command, args, { onProgress, signal, timeoutMs } = {}) {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) {
        reject(abortError())
        return
      }
      let child
      try {
        child = spawn(exe, [...prefixArgs, this.pyScript, command], {
          windowsHide: true,
          stdio: ['pipe', 'pipe', 'pipe'],
          env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' },
        })
      } catch (error) {
        reject(new Error('启动 Python 失败：' + messageOf(error)))
        return
      }

      let settled = false
      let buffer = ''
      let stderr = ''
      let result
      let protocolError = ''
      let timer = null

      const cleanup = () => {
        if (timer) clearTimeout(timer)
        if (signal) signal.removeEventListener('abort', onAbort)
      }
      const finish = (fn, value) => {
        if (settled) return
        settled = true
        cleanup()
        fn(value)
      }
      const onAbort = () => {
        try { child.kill() } catch { /* ignore */ }
        finish(reject, abortError())
      }

      if (signal) signal.addEventListener('abort', onAbort, { once: true })
      if (timeoutMs && timeoutMs > 0) {
        timer = setTimeout(() => {
          try { child.kill() } catch { /* ignore */ }
          finish(reject, new Error(`图像处理超时（${Math.round(timeoutMs / 1000)} 秒）`))
        }, timeoutMs)
      }

      child.stdout.setEncoding('utf8')
      child.stderr.setEncoding('utf8')
      child.stdout.on('data', (chunk) => {
        buffer += chunk
        if (buffer.length > 32 * 1024 * 1024) buffer = buffer.slice(-16 * 1024 * 1024)
        let index
        while ((index = buffer.indexOf('\n')) >= 0) {
          const line = buffer.slice(0, index).trim()
          buffer = buffer.slice(index + 1)
          if (!line) continue
          let event
          try { event = JSON.parse(line) } catch { continue }
          if (!event || typeof event !== 'object') continue
          if (event.type === 'progress') {
            try { onProgress?.(Number(event.current) || 0, Number(event.total) || 0, event.message || '') } catch { /* ignore */ }
          } else if (event.type === 'result') {
            result = event.data
          } else if (event.type === 'error') {
            protocolError = String(event.message || '图像处理失败')
          }
        }
      })
      child.stderr.on('data', (chunk) => {
        stderr = (stderr + chunk).slice(-16000)
      })
      child.on('error', (error) => {
        finish(reject, new Error('启动 Python 失败：' + messageOf(error)))
      })
      child.on('close', (code) => {
        if (settled) return
        if (protocolError) {
          finish(reject, new Error(protocolError))
          return
        }
        if (code !== 0) {
          const detail = stderr.trim().split(/\r?\n/).filter(Boolean).slice(-2).join(' ')
          finish(reject, new Error(detail || `Python 退出码 ${code}`))
          return
        }
        if (result === undefined) {
          finish(reject, new Error('Python 未返回结果' + (stderr.trim() ? '：' + stderr.trim().slice(-500) : '')))
          return
        }
        finish(resolve, result)
      })
      child.stdin.on('error', () => {})
      try {
        child.stdin.end(JSON.stringify(args ?? {}), 'utf8')
      } catch (error) {
        finish(reject, new Error('写入 Python 参数失败：' + messageOf(error)))
      }
    })
  }

  async python(command, args, options = {}) {
    const runtime = await this.ensurePython()
    return this._runPythonAt(runtime.exe, runtime.prefixArgs, command, args, options)
  }

  async status({ force = false } = {}) {
    if (force) {
      this.pythonRuntime = null
      this.pythonInfo = null
      this.pythonError = null
      this.pythonPromise = null
    }
    try {
      await this.ensurePython()
      await this._cleanupCache()
      return {
        ok: true,
        python: { ok: true, ...this.pythonInfo },
        supported: { common: [...COMMON_EXTS].map((x) => x.slice(1)).join(', '), raw: [...RAW_EXTS].map((x) => x.slice(1)).join(', ') },
        cacheDir: this.cacheDir,
        cachePending: this.cachePending.size,
      }
    } catch (error) {
      return {
        ok: false,
        error: messageOf(error),
        python: { ok: false, error: messageOf(error) },
        cacheDir: this.cacheDir,
      }
    }
  }

  async faceStatus() {
    try {
      return await this.python('face_probe', {})
    } catch (error) {
      return { available: false, error: messageOf(error), missingDependencies: [], missingModels: [] }
    }
  }

  // -------------------------------------------------------------------------
  // 目录、选择规则与路径安全
  // -------------------------------------------------------------------------

  async normalizeFolder(folder) {
    const expanded = expandHome(folder)
    if (!expanded) throw errorWithCode('请先输入或选择图片文件夹', 'INVALID_FOLDER')
    const resolved = path.resolve(expanded)
    let info
    try {
      info = await stat(resolved)
    } catch (error) {
      throw errorWithCode(`无法访问文件夹：${resolved}（${messageOf(error)}）`, 'INVALID_FOLDER')
    }
    if (!info.isDirectory()) throw errorWithCode(`不是文件夹：${resolved}`, 'INVALID_FOLDER')
    return resolved
  }

  async listFolder(folder, { sort = 'name', formats } = {}) {
    const resolved = await this.normalizeFolder(folder)
    const sortMode = normalizeImageSortMode(sort)
    const selectedFormats = normalizeImageFormatFilters(formats)
    if (selectedFormats.size === 0) throw errorWithCode('请至少选择一种图片格式。', 'INVALID_FORMAT')
    const entries = await readdir(resolved, { withFileTypes: true })
    const rows = entries.filter((entry) => {
      if (!entry.isFile()) return false
      const ext = path.extname(entry.name).toLowerCase()
      return IMAGE_EXTS.has(ext) && selectedFormats.has(imageFormatId(ext))
    })
    const images = []
    let common = 0
    let raw = 0
    for (const entry of rows) {
      try {
        const full = path.join(resolved, entry.name)
        const info = await stat(full)
        if (!info.isFile()) continue
        const ext = path.extname(entry.name).toLowerCase()
        const kind = RAW_EXTS.has(ext) ? 'raw' : 'image'
        if (kind === 'raw') raw += 1; else common += 1
        images.push({
          name: entry.name,
          ext: ext.slice(1),
          kind,
          size: info.size,
          mtimeMs: Math.round(info.mtimeMs),
          version: `${Math.round(info.mtimeMs)}-${info.size}`,
        })
      } catch {
        // 单个文件在列举期间被删除或不可读时跳过，其他文件照常展示。
      }
    }
    const captureTimes = new Map()
    if (sortMode === 'exif' && images.length > 0) {
      try {
        const result = await this.python('capture_times', {
          items: images.map((item) => ({ path: path.join(resolved, item.name), name: item.name })),
        })
        for (const row of Array.isArray(result?.items) ? result.items : []) {
          const name = typeof row?.name === 'string' ? row.name : ''
          const time = typeof row?.timeMs === 'number' && Number.isFinite(row.timeMs) ? row.timeMs : NaN
          if (name && Number.isFinite(time)) captureTimes.set(name, time)
        }
      } catch {
        // Python 或元数据读取不可用时，按 EXIF 排序的请求仍可使用文件修改时间。
      }
    }
    images.sort(compareImageRows(sortMode, captureTimes))
    const grouping = await this.readGrouping(resolved, new Set(images.map((item) => item.name)))
    return {
      folder: resolved,
      images,
      total: images.length,
      counts: { common, raw },
      sort: sortMode,
      formats: IMAGE_FORMAT_IDS.filter((id) => selectedFormats.has(id)),
      generatedAt: Date.now(),
      grouping,
    }
  }

  async readGrouping(folder, allowedNames = null) {
    const resolved = await this.normalizeFolder(folder)
    const file = path.join(resolved, GROUP_FILE_NAME)
    let text
    try {
      text = await readFile(file, 'utf8')
    } catch (error) {
      if (error?.code === 'ENOENT') {
        // 旧版本的输出文件在首次读取时原地改名，保留原有分组内容。
        const legacy = path.join(resolved, LEGACY_GROUP_FILE_NAME)
        try {
          await rename(legacy, file)
          text = await readFile(file, 'utf8')
        } catch (legacyError) {
          if (legacyError?.code === 'ENOENT') return { exists: false, groups: [], AiSelectPhoto: [], FaceGroups: null, updatedAt: null }
          return { exists: false, groups: [], AiSelectPhoto: [], FaceGroups: null, updatedAt: null, error: '无法读取分组文件：' + messageOf(legacyError) }
        }
      } else {
        return { exists: false, groups: [], AiSelectPhoto: [], FaceGroups: null, updatedAt: null, error: '无法读取分组文件：' + messageOf(error) }
      }
    }
    let parsed
    try {
      parsed = JSON.parse(text.replace(/^\uFEFF/, ''))
    } catch {
      return { exists: true, groups: [], AiSelectPhoto: [], FaceGroups: null, updatedAt: null, error: '分组文件不是有效的 JSON' }
    }
    const rawGroups = Array.isArray(parsed) ? parsed : (Array.isArray(parsed?.groups) ? parsed.groups : [])
    const seen = new Set()
    const groups = []
    for (const rawGroup of rawGroups) {
      const values = Array.isArray(rawGroup) ? rawGroup : (Array.isArray(rawGroup?.images) ? rawGroup.images : [])
      const names = []
      for (const value of values) {
        if (typeof value !== 'string' || !value || value.includes('/') || value.includes('\\')) continue
        if (allowedNames && !allowedNames.has(value)) continue
        if (seen.has(value)) continue
        seen.add(value)
        names.push(value)
      }
      if (names.length > 0) groups.push(names)
    }
    const rawAiSelection = Array.isArray(parsed?.[AI_SELECTION_KEY]) ? parsed[AI_SELECTION_KEY] : []
    const aiSelections = []
    const seenAiSelections = new Set()
    for (const value of rawAiSelection) {
      if (typeof value !== 'string' || !value || value.includes('/') || value.includes('\\')) continue
      if (allowedNames && !allowedNames.has(value)) continue
      if (seenAiSelections.has(value)) continue
      seenAiSelections.add(value)
      aiSelections.push(value)
    }
    return {
      exists: true,
      groups,
      AiSelectPhoto: aiSelections,
      FaceGroups: sanitizeFaceGroups(parsed?.[FACE_GROUPING_KEY], allowedNames),
      updatedAt: typeof parsed?.updatedAt === 'string' ? parsed.updatedAt : null,
    }
  }

  async writeOutputFile(resolved, payload) {
    const target = path.join(resolved, GROUP_FILE_NAME)
    const temp = path.join(resolved, `.${GROUP_FILE_NAME}.${process.pid}.${Date.now()}.tmp`)
    await writeFile(temp, JSON.stringify(payload, null, 2) + '\n', 'utf8')
    try {
      await rename(temp, target)
    } catch (error) {
      try { await unlink(temp) } catch { /* ignore */ }
      throw errorWithCode('保存分组文件失败：' + messageOf(error), 'GROUP_FILE_WRITE_FAILED')
    }
  }

  async saveGrouping(folder, groups) {
    const resolved = await this.normalizeFolder(folder)
    const listing = await this.listFolder(resolved)
    const allowedNames = new Set(listing.images.map((item) => item.name))
    const seen = new Set()
    const clean = []
    for (const rawGroup of (Array.isArray(groups) ? groups : [])) {
      const values = Array.isArray(rawGroup) ? rawGroup : (Array.isArray(rawGroup?.images) ? rawGroup.images : [])
      const names = []
      for (const value of values) {
        if (typeof value !== 'string' || !allowedNames.has(value) || seen.has(value)) continue
        seen.add(value)
        names.push(value)
      }
      if (names.length > 0) clean.push(names)
    }
    const updatedAt = new Date().toISOString()
    const aiSelections = Array.isArray(listing.grouping?.AiSelectPhoto) ? listing.grouping.AiSelectPhoto : []
    const faceGroups = listing.grouping?.FaceGroups || null
    const payload = { version: 3, updatedAt, groups: clean, [AI_SELECTION_KEY]: aiSelections, [FACE_GROUPING_KEY]: faceGroups }
    await this.writeOutputFile(resolved, payload)
    return { exists: true, groups: clean, AiSelectPhoto: aiSelections, FaceGroups: faceGroups, updatedAt }
  }

  async saveAiSelection(folder, names) {
    const resolved = await this.normalizeFolder(folder)
    const listing = await this.listFolder(resolved)
    const allowedNames = new Set(listing.images.map((item) => item.name))
    const seen = new Set()
    const clean = []
    for (const value of (Array.isArray(names) ? names : [])) {
      if (typeof value !== 'string' || !allowedNames.has(value) || seen.has(value)) continue
      seen.add(value)
      clean.push(value)
    }
    const updatedAt = new Date().toISOString()
    const groups = Array.isArray(listing.grouping?.groups) ? listing.grouping.groups : []
    const faceGroups = listing.grouping?.FaceGroups || null
    const payload = { version: 3, updatedAt, groups, [AI_SELECTION_KEY]: clean, [FACE_GROUPING_KEY]: faceGroups }
    await this.writeOutputFile(resolved, payload)
    return { exists: true, groups, AiSelectPhoto: clean, FaceGroups: faceGroups, updatedAt }
  }

  async saveFaceGroups(folder, result) {
    const resolved = await this.normalizeFolder(folder)
    const listing = await this.listFolder(resolved)
    const allowedNames = new Set(listing.images.map((item) => item.name))
    const faceGroups = sanitizeFaceGroups(result, allowedNames)
    if (!faceGroups) throw errorWithCode('人物分组结果无效', 'INVALID_ARGUMENT')
    const updatedAt = new Date().toISOString()
    const groups = Array.isArray(listing.grouping?.groups) ? listing.grouping.groups : []
    const aiSelections = Array.isArray(listing.grouping?.AiSelectPhoto) ? listing.grouping.AiSelectPhoto : []
    const payload = { version: 3, updatedAt, groups, [AI_SELECTION_KEY]: aiSelections, [FACE_GROUPING_KEY]: faceGroups }
    await this.writeOutputFile(resolved, payload)
    return { exists: true, groups, AiSelectPhoto: aiSelections, FaceGroups: faceGroups, updatedAt }
  }

  async validateFiles(folder, files) {
    const resolvedFolder = await this.normalizeFolder(folder)
    if (!Array.isArray(files) || files.length === 0) {
      throw errorWithCode('没有选中任何图片', 'EMPTY_SELECTION')
    }
    const seen = new Set()
    const rows = []
    for (const value of files) {
      const name = String(value ?? '')
      if (!name || name !== path.basename(name) || name === '.' || name === '..' || name.includes('/') || name.includes('\\')) {
        throw errorWithCode('文件名无效：' + name, 'INVALID_FILE')
      }
      if (seen.has(name)) continue
      seen.add(name)
      const ext = path.extname(name).toLowerCase()
      if (!IMAGE_EXTS.has(ext)) throw errorWithCode('不支持的图片格式：' + name, 'INVALID_FILE')
      const full = path.join(resolvedFolder, name)
      let info
      try {
        info = await stat(full)
      } catch {
        throw errorWithCode('图片不存在或已被移动：' + name, 'MISSING_FILE')
      }
      if (!info.isFile()) throw errorWithCode('不是图片文件：' + name, 'INVALID_FILE')
      rows.push({
        name,
        path: full,
        ext,
        kind: RAW_EXTS.has(ext) ? 'raw' : 'image',
        size: info.size,
        mtimeMs: Math.round(info.mtimeMs),
        version: `${Math.round(info.mtimeMs)}-${info.size}`,
      })
    }
    return rows
  }

  async matchNames(folder, query, { formats } = {}) {
    const listing = await this.listFolder(folder, { formats })
    const tokens = String(query ?? '')
      .split(/[,，]/)
      .map((part) => part.trim())
      .filter(Boolean)
    const names = listing.images.map((item) => item.name.toLowerCase())
    const used = new Set()
    const matched = []
    const unmatched = []
    for (const token of tokens) {
      const lowered = token.toLowerCase()
      let index = -1
      for (let i = 0; i < names.length; i += 1) {
        if (!used.has(i) && names[i] === lowered) { index = i; break }
      }
      if (index < 0) {
        for (let i = 0; i < names.length; i += 1) {
          if (!used.has(i) && names[i].includes(lowered)) { index = i; break }
        }
      }
      if (index >= 0) {
        used.add(index)
        matched.push(listing.images[index].name)
      } else {
        unmatched.push(token)
      }
    }
    return { folder: listing.folder, tokens, matched, unmatched, total: listing.total }
  }

  async suggestFilterFolder(folder) {
    const resolved = await this.normalizeFolder(folder)
    for (let number = 1; number <= 99999; number += 1) {
      const candidate = path.join(resolved, filterFolderName(resolved, number))
      if (!existsSync(candidate)) return candidate
    }
    throw errorWithCode('无法在源文件夹内找到可用的筛选文件夹编号', 'NO_FILTER_FOLDER')
  }

  async allocateFilterFolder(folder) {
    const resolved = await this.normalizeFolder(folder)
    for (let number = 1; number <= 99999; number += 1) {
      const candidate = path.join(resolved, filterFolderName(resolved, number))
      try {
        await mkdir(candidate)
        return candidate
      } catch (error) {
        if (error?.code === 'EEXIST') continue
        throw error
      }
    }
    throw errorWithCode('无法在源文件夹内找到可用的筛选文件夹编号', 'NO_FILTER_FOLDER')
  }

  async resolveOutputDir(value, fallbackFolder) {
    const raw = expandHome(value) || fallbackFolder
    const resolved = path.resolve(raw)
    try {
      await mkdir(resolved, { recursive: true })
      const info = await stat(resolved)
      if (!info.isDirectory()) throw new Error('不是文件夹')
      return resolved
    } catch (error) {
      throw errorWithCode(`无法使用输出文件夹：${resolved}（${messageOf(error)}）`, 'INVALID_OUTPUT')
    }
  }

  uniqueStem(outDir, stem, ext) {
    if (!existsSync(path.join(outDir, `${stem}${ext}`))) return stem
    let index = 1
    while (existsSync(path.join(outDir, `${stem}(${index})${ext}`))) index += 1
    return `${stem}(${index})`
  }

  reserveUniqueFile(outDir, stem, ext) {
    mkdirSync(outDir, { recursive: true })
    let index = 0
    while (index < 100000) {
      const name = index === 0 ? `${stem}${ext}` : `${stem}(${index})${ext}`
      const target = path.join(outDir, name)
      try {
        const fd = openSync(target, 'wx')
        closeSync(fd)
        return target
      } catch (error) {
        if (error?.code !== 'EEXIST') throw error
        index += 1
      }
    }
    throw errorWithCode('无法为输出文件找到可用名称', 'INVALID_NAME')
  }

  // -------------------------------------------------------------------------
  // 缩略图 / 大图缓存
  // -------------------------------------------------------------------------

  async _cleanupCache() {
    if (this.cacheCleaned) return
    this.cacheCleaned = true
    this.cacheCleanupPromise = (async () => {
      try {
        const files = await readdir(this.cacheDir)
        const cutoff = Date.now() - 7 * 24 * 3600 * 1000
        for (const file of files.slice(0, 4000)) {
          const full = path.join(this.cacheDir, file)
          try {
            const info = await lstat(full)
            if (info.isFile() && info.mtimeMs < cutoff) await unlink(full)
          } catch { /* ignore */ }
        }
      } catch { /* cache dir may not exist yet */ }
    })()
  }

  async getCachedImage(kind, folder, name, edgeValue, { signal } = {}) {
    if (signal?.aborted) throw abortError()
    const items = await this.validateFiles(folder, [name])
    const item = items[0]
    let edge = Number(edgeValue)
    if (!Number.isFinite(edge) || edge < 0) edge = 0
    if (kind === 'thumb') {
      edge = Math.round(edge)
      if (edge <= 0) edge = DEFAULT_THUMB_EDGE
      edge = Math.max(32, Math.min(4096, edge))
    } else {
      edge = Math.round(edge)
      if (edge > 0) edge = Math.max(64, Math.min(8192, edge))
      else edge = 0
    }

    const key = hashText([CACHE_VERSION, kind, item.path, item.version, edge].join('|'))
    this.cacheCleaned || void this._cleanupCache()
    const cacheFile = path.join(this.cacheDir, `${key}.cache`)
    const metaFile = path.join(this.cacheDir, `${key}.json`)

    if (existsSync(cacheFile)) {
      try {
        const meta = JSON.parse(await readFile(metaFile, 'utf8'))
        if (meta && typeof meta.mime === 'string' && Number.isFinite(meta.width) && Number.isFinite(meta.height)) {
          return { file: cacheFile, mime: meta.mime, width: meta.width, height: meta.height }
        }
      } catch { /* regenerate below */ }
    }

    const existing = this.cachePending.get(key)
    if (existing) return awaitWithAbort(existing, signal)
    const gate = this.decodeGates[kind] || this.decodeGates.thumb
    const task = (async () => {
      const release = await gate.acquire(signal)
      try {
        if (signal?.aborted) throw abortError()
        await mkdir(this.cacheDir, { recursive: true })
        const result = await this.python(kind, { path: item.path, out: cacheFile, edge }, { signal })
        try {
          await writeFile(metaFile, JSON.stringify({ mime: result.mime, width: result.width, height: result.height }), 'utf8')
        } catch { /* metadata is optional; MIME can be sniffed from bytes */ }
        return {
          file: cacheFile,
          mime: result.mime || 'image/jpeg',
          width: Number(result.width),
          height: Number(result.height),
        }
      } finally {
        release()
      }
    })()
    this.cachePending.set(key, task)
    try {
      return await awaitWithAbort(task, signal)
    } finally {
      if (this.cachePending.get(key) === task) this.cachePending.delete(key)
    }
  }

  // -------------------------------------------------------------------------
  // 后台任务
  // -------------------------------------------------------------------------

  jobView(job) {
    return {
      id: job.id,
      type: job.type,
      title: job.title,
      status: job.status,
      progress: job.progress,
      total: job.total,
      message: job.message,
      createdAt: job.createdAt,
      updatedAt: job.updatedAt,
      endedAt: job.endedAt,
      result: job.result,
      error: job.error,
      cancelling: job.cancelling === true,
    }
  }

  pruneJobs() {
    if (this.jobs.size <= 120) return
    const done = [...this.jobs.values()].filter((job) => job.status !== 'running').sort((a, b) => a.createdAt - b.createdAt)
    for (const job of done.slice(0, this.jobs.size - 100)) {
      this.jobs.delete(job.id)
    }
  }

  createJob({ type, title, total = 0, runner }) {
    const running = this.activeJobId ? this.jobs.get(this.activeJobId) : null
    if (running && running.status === 'running') {
      throw errorWithCode('已有任务正在进行，请稍候。', 'JOB_BUSY')
    }
    const id = randomUUID()
    const controller = new AbortController()
    const job = {
      id, type, title, status: 'running', progress: 0, total,
      message: '', createdAt: Date.now(), updatedAt: Date.now(), endedAt: null,
      result: null, error: null, controller, cancelling: false,
    }
    this.jobs.set(id, job)
    this.activeJobId = id
    const progress = (current, count, message = '') => {
      if (job.status !== 'running') return
      job.progress = Math.max(0, Math.min(Number(current) || 0, Number(count) || job.total || 0))
      job.total = Math.max(Number(count) || 0, job.total || 0, job.progress)
      if (message) job.message = String(message)
      job.updatedAt = Date.now()
    }
    setImmediate(async () => {
      try {
        const result = await runner({ progress, signal: controller.signal, job })
        if (job.status !== 'running') return
        if (controller.signal.aborted || job.cancelling) {
          job.result = result === undefined ? null : result
          job.status = 'cancelled'
          job.error = '已取消'
          job.endedAt = Date.now()
          job.updatedAt = job.endedAt
          return
        }
        job.result = result
        if (result && Number.isFinite(Number(result.total))) job.total = Number(result.total)
        job.progress = job.total || job.progress
        job.status = 'done'
        job.endedAt = Date.now()
        job.updatedAt = job.endedAt
      } catch (error) {
        if (job.status !== 'running') return
        if (error?.name === 'AbortError' || controller.signal.aborted || job.cancelling) {
          job.status = 'cancelled'
          job.error = '已取消'
        } else {
          job.status = 'error'
          job.error = messageOf(error)
          if (this.logger?.error) this.logger.error('[photo-view-and-selector] job failed', error)
        }
        job.endedAt = Date.now()
        job.updatedAt = job.endedAt
      } finally {
        job.controller = null
        job.cancelling = false
        if (this.activeJobId === id) this.activeJobId = null
        this.pruneJobs()
      }
    })
    return job
  }

  getJob(id) {
    const job = this.jobs.get(String(id || ''))
    return job ? this.jobView(job) : null
  }

  listJobs() {
    return [...this.jobs.values()].sort((a, b) => b.createdAt - a.createdAt).slice(0, 30).map((job) => this.jobView(job))
  }

  cancelJob(id) {
    const job = this.jobs.get(String(id || ''))
    if (!job) return null
    if (job.status === 'running' && !job.cancelling) {
      job.cancelling = true
      job.updatedAt = Date.now()
      try { job.controller?.abort() } catch { /* ignore */ }
    }
    return this.jobView(job)
  }

  async waitForJob(id, { signal } = {}) {
    for (;;) {
      if (signal?.aborted) {
        this.cancelJob(id)
        throw abortError()
      }
      const job = this.getJob(id)
      if (!job) throw errorWithCode('找不到任务：' + id, 'JOB_NOT_FOUND')
      if (job.status !== 'running') return job
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          if (signal) signal.removeEventListener('abort', onAbort)
          resolve()
        }, 100)
        const onAbort = () => {
          clearTimeout(timer)
          this.cancelJob(id)
          reject(abortError())
        }
        if (signal) signal.addEventListener('abort', onAbort, { once: true })
      })
    }
  }

  // -------------------------------------------------------------------------
  // 实际业务操作
  // -------------------------------------------------------------------------

  async runTransfer({ folder, files, operation, destination, newFolder }, hooks) {
    const move = operation === 'move'
    if (!move && operation !== 'copy') throw errorWithCode('文件操作只支持 copy 或 move', 'INVALID_ARGUMENT')
    const sourceFolder = await this.normalizeFolder(folder)
    const items = await this.validateFiles(sourceFolder, files)
    const total = items.length
    let targetDir
    if (newFolder) {
      targetDir = await this.allocateFilterFolder(sourceFolder)
    } else {
      if (!destination || !String(destination).trim()) throw errorWithCode('请选择目标文件夹', 'INVALID_DESTINATION')
      targetDir = await this.resolveOutputDir(destination, sourceFolder + path.sep)
      if (samePath(targetDir, sourceFolder)) throw errorWithCode('目标文件夹不能与当前文件夹相同', 'INVALID_DESTINATION')
    }

    hooks.progress(0, total)
    let cursor = 0
    let processed = 0
    const skipped = []
    const failed = []
    const concurrency = Math.min(4, total)
    const worker = async () => {
      for (;;) {
        if (hooks.signal.aborted) return
        const index = cursor
        cursor += 1
        if (index >= total) return
        const item = items[index]
        const target = path.join(targetDir, item.name)
        if (await pathExists(target)) {
          skipped.push(item.name)
        } else {
          try {
            if (move) await moveNoReplaceSafe(item.path, target)
            else await copyFile(item.path, target, fsConstants.COPYFILE_EXCL)
          } catch (error) {
            if (error?.code === 'EEXIST') skipped.push(item.name)
            else failed.push({ name: item.name, error: messageOf(error) })
          }
        }
        processed += 1
        hooks.progress(processed, total)
      }
    }
    await Promise.all(Array.from({ length: concurrency }, () => worker()))
    const result = {
      kind: 'transfer',
      operation,
      verb: move ? '移动' : '复制',
      sourceFolder,
      targetDir,
      total,
      succeeded: total - skipped.length - failed.length,
      skipped,
      failed,
    }
    if (hooks.signal.aborted) return { ...result, cancelled: true }
    return result
  }

  async runRecycle({ folder, files, confirm }, hooks) {
    if (confirm !== true) throw errorWithCode('移动到回收站需要明确确认', 'CONFIRM_REQUIRED')
    const items = await this.validateFiles(folder, files)
    const total = items.length
    hooks.progress(0, total)
    let result
    try {
      result = await this.python('recycle', { paths: items.map((item) => item.path) }, {
        signal: hooks.signal,
        onProgress: (current, count) => hooks.progress(current, count),
      })
    } catch (error) {
      if (error?.name === 'AbortError' || hooks.signal.aborted) {
        // Python 在回收站调用期间被终止，按磁盘现状对账，返回已经移走的文件数。
        const remaining = items.filter((item) => existsSync(item.path))
        const succeeded = total - remaining.length
        return {
          kind: 'recycle',
          targetDir: null,
          total,
          succeeded,
          skipped: [],
          failed: [],
          cancelled: true,
        }
      }
      throw error
    }
    return {
      kind: 'recycle',
      targetDir: null,
      total,
      succeeded: Number(result.count) || 0,
      skipped: [],
      failed: Array.isArray(result.failed) ? result.failed : [],
    }
  }

  async runStitch({ folder, files, columns, outputDir, outputName, format }, hooks) {
    const sourceFolder = await this.normalizeFolder(folder)
    const items = await this.validateFiles(sourceFolder, files)
    const columnCount = parsePositiveInt(columns, '拼接列数', { max: 100 })
    const fmt = formatFromPython(normalizeFormat(format).format)
    const outDir = await this.resolveOutputDir(outputDir, sourceFolder)
    const stem = sanitizeStem(outputName || `${path.basename(sourceFolder)}_缩略图_${nowStamp()}`, fmt.ext)
    const outPath = this.reserveUniqueFile(outDir, stem, fmt.ext)
    try {
      const result = await this.python('stitch', {
        items: items.map((item) => ({ path: item.path, name: item.name })),
        columns: columnCount,
        format: fmt.format,
        out: outPath,
      }, {
        signal: hooks.signal,
        onProgress: (current, total, message) => hooks.progress(current, total, message),
      })
      return {
        kind: 'stitch',
        targetDir: outDir,
        outPath: result.path,
        total: items.length,
        succeeded: Number(result.count) || 0,
        count: Number(result.count) || 0,
        failed: Array.isArray(result.failed) ? result.failed : [],
        width: result.width,
        height: result.height,
      }
    } catch (error) {
      try { if (existsSync(outPath) && statSync(outPath).size === 0) unlinkSync(outPath) } catch { /* ignore */ }
      throw error
    }
  }

  async runBatchExport({ folder, files, outputDir, format, longEdge, maxSizeMB }, hooks) {
    const sourceFolder = await this.normalizeFolder(folder)
    const items = await this.validateFiles(sourceFolder, files)
    const fmt = normalizeFormat(format)
    const outDir = await this.resolveOutputDir(outputDir, sourceFolder)
    let long = 0
    if (longEdge !== undefined && longEdge !== null && String(longEdge).trim() !== '') {
      long = parsePositiveInt(longEdge, '长边像素', { max: 100000 })
    }
    const maxBytes = parseMaxBytes(maxSizeMB)
    const result = await this.python('batch', {
      items: items.map((item) => ({ path: item.path, name: item.name })),
      outDir,
      format: fmt.format,
      longEdge: long || 0,
      maxBytes: maxBytes || 0,
    }, {
      signal: hooks.signal,
      onProgress: (current, total, message) => hooks.progress(current, total, message),
    })
    return {
      kind: 'batch-export',
      targetDir: outDir,
      outDir,
      total: items.length,
      succeeded: Number(result.count) || 0,
      count: Number(result.count) || 0,
      failed: Array.isArray(result.failed) ? result.failed : [],
      files: Array.isArray(result.files) ? result.files : [],
    }
  }

  async runSingleExport(args, hooks) {
    const sourceFolder = await this.normalizeFolder(args.folder)
    const items = await this.validateFiles(sourceFolder, [args.file || args.name])
    const item = items[0]
    const fmt = normalizeFormat(args.format)
    const outDir = await this.resolveOutputDir(args.outputDir, sourceFolder)
    const stem = sanitizeStem(args.outputStem || path.parse(item.name).name, fmt.ext)
    let rawWidth = args.width
    let rawHeight = args.height
    if (rawWidth === undefined || rawWidth === null || rawWidth === '' || rawHeight === undefined || rawHeight === null || rawHeight === '') {
      const dimensions = await this.getCachedImage('image', sourceFolder, item.name, 0)
      if (rawWidth === undefined || rawWidth === null || rawWidth === '') rawWidth = dimensions.width
      if (rawHeight === undefined || rawHeight === null || rawHeight === '') rawHeight = dimensions.height
    }
    const width = parsePositiveInt(rawWidth, '输出宽度')
    const height = parsePositiveInt(rawHeight, '输出高度')
    const xCount = parseNonNegativeInt(args.xCount ?? 1, 'X 切片数量', { max: 1000 })
    const yCount = parseNonNegativeInt(args.yCount ?? 1, 'Y 切片数量', { max: 1000 })
    if (xCount < 1 || yCount < 1) throw errorWithCode('切片数量需≥1', 'INVALID_ARGUMENT')
    const xGap = parseNonNegativeInt(args.xGap ?? 0, 'X 切片间隔', { max: 100000 })
    const yGap = parseNonNegativeInt(args.yGap ?? 0, 'Y 切片间隔', { max: 100000 })
    if (((width - (xCount - 1) * xGap) / xCount) < 1 || ((height - (yCount - 1) * yGap) / yCount) < 1) {
      throw errorWithCode('切片间隔过大，单张尺寸不足 1px，请减小间隔或数量。', 'INVALID_ARGUMENT')
    }
    const maxBytes = parseMaxBytes(args.maxSizeMB)
    const payload = {
      path: item.path,
      outDir,
      outStem: stem,
      format: fmt.format,
      width, height, xCount, xGap, yCount, yGap,
      maxBytes: maxBytes || 0,
    }
    if (args.center && typeof args.center === 'object') payload.center = { x: Number(args.center.x), y: Number(args.center.y) }
    if (args.rect && typeof args.rect === 'object') payload.rect = { x: Number(args.rect.x), y: Number(args.rect.y), w: Number(args.rect.w), h: Number(args.rect.h) }
    if (args.scale !== undefined) payload.scale = Number(args.scale)
    if (args.angle !== undefined) payload.angle = Number(args.angle)
    for (const [label, value] of [['中心 X', payload.center?.x], ['中心 Y', payload.center?.y], ['缩放', payload.scale], ['角度', payload.angle], ['区域 X', payload.rect?.x], ['区域 Y', payload.rect?.y], ['区域宽', payload.rect?.w], ['区域高', payload.rect?.h]]) {
      if (value !== undefined && !Number.isFinite(value)) throw errorWithCode(`${label} 必须为有限数值`, 'INVALID_ARGUMENT')
    }
    const result = await this.python('single', payload, {
      signal: hooks.signal,
      onProgress: (current, total, message) => hooks.progress(current, total, message),
    })
    return {
      kind: 'single-export',
      targetDir: result.targetDir,
      outDir: result.targetDir,
      total: xCount * yCount,
      succeeded: Number(result.count) || 0,
      count: Number(result.count) || 0,
      failed: Array.isArray(result.failed) ? result.failed : [],
      files: Array.isArray(result.files) ? result.files : [],
      width: result.width,
      height: result.height,
      sourceWidth: result.sourceWidth,
      sourceHeight: result.sourceHeight,
    }
  }

  async runGrouping(args, hooks) {
    const { folder, files } = args
    const options = parseGroupingOptions(args)
    const sourceFolder = await this.normalizeFolder(folder)
    const listing = await this.listFolder(sourceFolder)
    let items
    if (Array.isArray(files) && files.length > 0) {
      const selected = await this.validateFiles(sourceFolder, files)
      items = selected.map((item) => ({ path: item.path, name: item.name }))
    } else {
      items = listing.images.map((item) => ({
        path: path.join(sourceFolder, item.name),
        name: item.name,
      }))
    }
    if (items.length === 0) {
      return { kind: 'grouping', folder: sourceFolder, total: 0, count: 0, groups: [], failed: [], ...options }
    }
    const result = await this.python('group', { items, ...options }, {
      signal: hooks.signal,
      onProgress: (current, total, message) => hooks.progress(current, total, message),
    })
    return {
      kind: 'grouping',
      folder: sourceFolder,
      total: items.length,
      count: Number(result.count) || 0,
      groups: Array.isArray(result.groups) ? result.groups : [],
      failed: Array.isArray(result.failed) ? result.failed : [],
      ...options,
      ...(result && result.dThreshold !== undefined ? { dThreshold: result.dThreshold } : {}),
      ...(result && result.aThreshold !== undefined ? { aThreshold: result.aThreshold } : {}),
      ...(result && result.aspectTolerance !== undefined ? { aspectTolerance: result.aspectTolerance } : {}),
      ...(result && result.correlationThreshold !== undefined ? { correlationThreshold: result.correlationThreshold } : {}),
    }
  }

  async runFaceGrouping(args, hooks) {
    const sourceFolder = await this.normalizeFolder(args.folder)
    const listing = await this.listFolder(sourceFolder)
    const params = parseFaceGroupingParams(args.params || {})
    const items = listing.images.map((item) => ({
      path: path.join(sourceFolder, item.name), name: item.name,
    }))
    if (items.length === 0) {
      return {
        kind: 'face-grouping', folder: sourceFolder, total: 0, groups: [],
        stats: { peopleCount: 0, provisionalCount: 0, faceObservations: 0, bodyObservations: 0, photosWithPeople: 0, photosWithoutPeople: 0, continuityAssignments: 0 },
        continuity: [], failed: [], params, generatedAt: new Date().toISOString(),
      }
    }
    const result = await this.python('face_group', { items, params }, {
      signal: hooks.signal,
      onProgress: (current, total, message) => hooks.progress(current, total, message),
    })
    const enriched = { ...result, generatedAt: new Date().toISOString() }
    const saved = await this.saveFaceGroups(sourceFolder, enriched)
    return {
      kind: 'face-grouping', folder: sourceFolder, total: items.length,
      ...saved.FaceGroups,
    }
  }

  async prepareAiSelection(args = {}) {
    const sourceFolder = await this.normalizeFolder(args.folder)
    const listing = await this.listFolder(sourceFolder)
    const rawGroups = Array.isArray(args.groups)
      ? args.groups
      : ((listing.grouping && listing.grouping.groups) || [])
    const selectedNames = Array.isArray(args.files) && args.files.length > 0
      ? (await this.validateFiles(sourceFolder, args.files)).map((item) => item.name)
      : undefined
    const batchSize = parsePositiveInt(args.batchSize ?? AI_DEFAULT_BATCH_SIZE, '单次对比的图片数量', { max: AI_MAX_BATCH_SIZE })
    const basePlan = buildAiSelectionPlan(listing.images, rawGroups, {
      batchSize, includeSameName: args.includeSameName === true, selectedNames,
    })
    if (basePlan.total === 0) throw errorWithCode('没有可提交给 AI 的图片。', 'INVALID_ARGUMENT')
    const pickCount = parsePositiveInt(
      args.pickCount ?? basePlan.defaultPickCount, '需要选中的图片数量（默认为选中组数）', { max: basePlan.total },
    )
    return {
      ...basePlan, folder: sourceFolder, pickCount,
      useHdImages: args.useHdImages === true,
    }
  }

  async runAiSelection(plan, hooks) {
    const total = plan.total
    let processed = 0
    let succeededBatches = 0
    const selectedPool = new Map()
    const failedImages = []
    const failedBatches = []
    const usage = { inputTokens: 0, outputTokens: 0, totalTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, reasoningTokens: 0 }
    const addUsage = (value) => {
      if (!value || typeof value !== 'object') return
      const input = Number(value.inputTokens ?? value.input_tokens ?? value.prompt_tokens ?? 0) || 0
      const output = Number(value.outputTokens ?? value.output_tokens ?? value.completion_tokens ?? 0) || 0
      const cacheRead = Number(value.cacheReadTokens ?? value.cache_read_input_tokens ?? value.prompt_cache_hit_tokens ?? 0) || 0
      const cacheWrite = Number(value.cacheWriteTokens ?? value.cache_creation_input_tokens ?? 0) || 0
      const reasoning = Number(value.reasoningTokens ?? value.reasoning_tokens ?? 0) || 0
      const totalValue = Number(value.totalTokens ?? value.total_tokens ?? 0) || (input + output)
      usage.inputTokens += input
      usage.outputTokens += output
      usage.totalTokens += totalValue
      usage.cacheReadTokens += cacheRead
      usage.cacheWriteTokens += cacheWrite
      usage.reasoningTokens += reasoning
    }
    hooks.progress(0, total, `准备对比 ${plan.batches.length} 批图片…`)
    for (let batchIndex = 0; batchIndex < plan.batches.length; batchIndex += 1) {
      if (hooks.signal?.aborted) throw abortError()
      const batch = plan.batches[batchIndex]
      const loaded = []
      const edge = plan.useHdImages ? AI_HD_IMAGE_EDGE : AI_LOW_IMAGE_EDGE
      for (let offset = 0; offset < batch.names.length; offset += 4) {
        const slice = batch.names.slice(offset, offset + 4)
        const results = await Promise.all(slice.map(async (name) => {
          try {
            const cached = await this.getCachedImage('thumb', plan.folder, name, edge, { signal: hooks.signal })
            return {
              ok: true,
              image: { name, bytes: await readFile(cached.file), mime: cached.mime, width: cached.width, height: cached.height },
            }
          } catch (error) {
            return { ok: false, name, error }
          }
        }))
        if (hooks.signal?.aborted) throw abortError()
        for (const result of results) {
          if (result.ok) loaded.push(result.image)
          else failedImages.push({ name: result.name, error: messageOf(result.error) })
        }
      }
      if (loaded.length === 0) {
        failedBatches.push({ batch: batchIndex + 1, error: '这一批图片都无法读取' })
        processed += batch.names.length
        hooks.progress(processed, total, `第 ${batchIndex + 1}/${plan.batches.length} 批没有可读取的图片`)
        continue
      }
      const topK = Math.min(plan.pickCount, loaded.length)
      try {
        const response = await this.aiRequest({
          prompt: buildAiRankingPrompt(loaded.map((image) => image.name), topK),
          images: loaded,
          signal: hooks.signal,
          maxTokens: Math.min(16000, Math.max(800, 300 + topK * 28)),
        })
        if (hooks.signal?.aborted) throw abortError()
        addUsage(response?.usage)
        const ranking = parseAiRanking(response?.text || '', loaded.map((image) => image.name), topK)
        for (let order = 0; order < ranking.length; order += 1) {
          const item = ranking[order]
          selectedPool.set(item.name, {
            name: item.name, score: item.score, batchIndex, order,
          })
        }
        succeededBatches += 1
      } catch (error) {
        if (error?.name === 'AbortError' || hooks.signal?.aborted) throw error?.name === 'AbortError' ? error : abortError()
        failedBatches.push({ batch: batchIndex + 1, error: messageOf(error) })
      }
      processed += batch.names.length
      hooks.progress(
        processed, total,
        `已完成第 ${batchIndex + 1}/${plan.batches.length} 批对比（${processed}/${total} 张）`,
      )
    }
    if (succeededBatches === 0 && failedBatches.length > 0) {
      throw errorWithCode(`自动选片失败：${failedBatches[0].error}`, 'AI_FAILED')
    }
    const ranked = [...selectedPool.values()].sort((left, right) => (
      right.score - left.score
      || left.batchIndex - right.batchIndex
      || left.order - right.order
    ))
    const selected = ranked.slice(0, plan.pickCount).map((item) => item.name)
    await this.saveAiSelection(plan.folder, selected)
    return {
      kind: 'ai-selection',
      folder: plan.folder,
      total: plan.total,
      processed,
      batches: plan.batches.length,
      groupsCount: plan.groupsCount,
      requested: plan.pickCount,
      selected,
      usage,
      failedImages,
      failedBatches,
      includeSameName: plan.includeSameName === true,
      useHdImages: plan.useHdImages === true,
      selectedOnly: plan.selectedOnly === true,
    }
  }

  startTransferJob(args) {
    const move = args.operation === 'move'
    return this.createJob({
      type: 'transfer',
      title: `${move ? '移动' : '复制'} ${Array.isArray(args.files) ? args.files.length : 0} 个文件`,
      total: Array.isArray(args.files) ? args.files.length : 0,
      runner: (hooks) => this.runTransfer(args, hooks),
    })
  }

  startRecycleJob(args) {
    return this.createJob({
      type: 'recycle',
      title: `移入回收站 ${Array.isArray(args.files) ? args.files.length : 0} 个文件`,
      total: Array.isArray(args.files) ? args.files.length : 0,
      runner: (hooks) => this.runRecycle(args, hooks),
    })
  }

  startStitchJob(args) {
    return this.createJob({
      type: 'stitch',
      title: `拼接 ${Array.isArray(args.files) ? args.files.length : 0} 张缩略图`,
      total: Array.isArray(args.files) ? args.files.length : 0,
      runner: (hooks) => this.runStitch(args, hooks),
    })
  }

  startBatchExportJob(args) {
    return this.createJob({
      type: 'batch-export',
      title: `调整导出 ${Array.isArray(args.files) ? args.files.length : 0} 张图片`,
      total: Array.isArray(args.files) ? args.files.length : 0,
      runner: (hooks) => this.runBatchExport(args, hooks),
    })
  }

  startSingleExportJob(args) {
    const xCount = Math.max(1, Number(args.xCount ?? 1) || 1)
    const yCount = Math.max(1, Number(args.yCount ?? 1) || 1)
    return this.createJob({
      type: 'single-export',
      title: `调整导出 ${args.file || args.name || '单张图片'}`,
      total: xCount * yCount,
      runner: (hooks) => this.runSingleExport(args, hooks),
    })
  }

  startGroupingJob(args) {
    parseGroupingOptions(args)
    const total = Math.max(0, Number(args.total) || 0)
    return this.createJob({
      type: 'grouping',
      title: `相似图片分组 ${total} 张`,
      total,
      runner: (hooks) => this.runGrouping(args, hooks),
    })
  }

  async startFaceGroupingJob(args = {}) {
    parseFaceGroupingParams(args.params || {})
    const status = await this.faceStatus()
    if (!status.available) {
      const missing = [...(status.missingDependencies || []), ...(status.missingModels || [])]
      throw errorWithCode(
        '人物分组所需的本地模型或依赖未就绪' + (missing.length ? '：' + missing.join('、') : status.error ? '：' + status.error : ''),
        'FACE_RUNTIME_UNAVAILABLE',
      )
    }
    const total = Math.max(0, Number(args.total) || 0)
    return this.createJob({
      type: 'face-grouping',
      title: `人物分组 ${total} 张`,
      total,
      runner: (hooks) => this.runFaceGrouping(args, hooks),
    })
  }

  async startAiSelectionJob(args = {}) {
    if (typeof this.aiRequest !== 'function') {
      throw errorWithCode('当前环境没有可用的 DeepSeek Flash 模型服务，无法自动选片。', 'AI_UNAVAILABLE')
    }
    const plan = await this.prepareAiSelection(args)
    return this.createJob({
      type: 'ai-selection',
      title: `自动选片 ${plan.total} 张`,
      total: plan.total,
      runner: (hooks) => this.runAiSelection(plan, hooks),
    })
  }

  async revealFolder(folder) {
    const resolved = await this.normalizeFolder(folder)
    let command
    let args
    if (process.platform === 'win32') {
      command = path.join(process.env.SystemRoot || 'C:\\Windows', 'explorer.exe')
      args = [resolved]
    } else if (process.platform === 'darwin') {
      command = 'open'
      args = [resolved]
    } else {
      command = 'xdg-open'
      args = [resolved]
    }
    await new Promise((resolve, reject) => {
      let child
      try {
        child = spawn(command, args, { detached: true, stdio: 'ignore', windowsHide: false })
      } catch (error) {
        reject(new Error('无法打开文件管理器：' + messageOf(error)))
        return
      }
      child.once('error', (error) => reject(new Error('无法打开文件管理器：' + messageOf(error))))
      child.once('spawn', () => {
        child.unref()
        resolve()
      })
    })
    return { folder: resolved }
  }

  // -------------------------------------------------------------------------
  // HTTP API
  // -------------------------------------------------------------------------

  _guard(req, res, mutation) {
    const origin = req.headers.origin
    if (req.headers['sec-fetch-site'] === 'cross-site') {
      sendJson(res, 403, { ok: false, error: '已拒绝跨站请求' })
      return false
    }
    if (typeof origin === 'string' && origin) {
      let same = false
      try { same = new URL(origin).host === req.headers.host } catch { same = false }
      if (!same) {
        sendJson(res, 403, { ok: false, error: '已拒绝跨站请求' })
        return false
      }
    }
    if (mutation && req.headers[MUTATION_HEADER] !== '1') {
      sendJson(res, 403, { ok: false, error: `缺少 ${MUTATION_HEADER} 请求头` })
      return false
    }
    return true
  }

  _serveFile(res, file, mime) {
    return new Promise((resolve) => {
      const stream = createReadStream(file)
      let started = false
      let finished = false
      const done = () => {
        if (finished) return
        finished = true
        resolve()
      }
      stream.once('error', () => {
        if (!started && !res.headersSent) sendJson(res, 404, { ok: false, error: '图像缓存读取失败' })
        else res.destroy()
        done()
      })
      stream.once('open', () => {
        started = true
        try {
          const info = statSync(file)
          res.writeHead(200, {
            'content-type': mime || 'application/octet-stream',
            'content-length': info.size,
            'cache-control': 'private, max-age=86400, immutable',
            'x-content-type-options': 'nosniff',
          })
        } catch {
          res.destroy()
          done()
          return
        }
        res.once('close', () => {
          stream.destroy()
          done()
        })
        stream.pipe(res)
        stream.once('end', done)
      })
    })
  }

  async handleApi(req, res, pathname) {
    const sub = pathname.slice(API_PREFIX.length).replace(/\/+$/, '') || '/'
    const method = req.method || 'GET'
    const mutation = method === 'POST'
    if (!this._guard(req, res, mutation)) return

    try {
      if (method === 'GET' && sub === '/status') {
        const status = await this.status()
        sendJson(res, 200, { ok: true, ...status })
        return
      }

      if (method === 'GET' && sub === '/face-status') {
        const face = await this.faceStatus()
        sendJson(res, 200, { ok: true, face })
        return
      }

      if (method === 'GET' && (sub === '/thumb' || sub === '/image')) {
        const url = new URL(req.url || '/', 'http://localhost')
        const folder = url.searchParams.get('folder') || ''
        const name = url.searchParams.get('name') || ''
        const edge = url.searchParams.get('edge') || (sub === '/thumb' ? String(DEFAULT_THUMB_EDGE) : '0')
        const controller = new AbortController()
        const abortIfPending = () => { if (!res.writableEnded) controller.abort() }
        res.once('close', abortIfPending)
        try {
          const cached = await this.getCachedImage(sub === '/thumb' ? 'thumb' : 'image', folder, name, edge, { signal: controller.signal })
          if (controller.signal.aborted) return
          await this._serveFile(res, cached.file, cached.mime)
        } finally {
          res.off('close', abortIfPending)
        }
        return
      }

      if (method === 'GET' && sub === '/groups') {
        const url = new URL(req.url || '/', 'http://localhost')
        const grouping = await this.readGrouping(url.searchParams.get('folder') || '')
        sendJson(res, 200, { ok: true, ...grouping })
        return
      }

      if (method === 'GET' && sub === '/job') {
        const url = new URL(req.url || '/', 'http://localhost')
        const job = this.getJob(url.searchParams.get('id') || '')
        if (!job) sendJson(res, 404, { ok: false, error: '找不到任务' })
        else sendJson(res, 200, { ok: true, job })
        return
      }

      if (method === 'GET' && sub === '/jobs') {
        sendJson(res, 200, { ok: true, jobs: this.listJobs() })
        return
      }

      if (method !== 'POST') {
        sendJson(res, 405, { ok: false, error: '不支持的请求方法' })
        return
      }

      const type = req.headers['content-type']
      if (typeof type !== 'string' || !type.toLowerCase().startsWith('application/json')) {
        sendJson(res, 415, { ok: false, error: '请求必须是 application/json' })
        return
      }
      let body
      try {
        body = parseJsonBody(await readBody(req))
      } catch (error) {
        sendJson(res, error?.code === 'BODY_TOO_LARGE' ? 413 : 400, { ok: false, error: messageOf(error) })
        return
      }

      if (sub === '/list') {
        const listing = await this.listFolder(body.folder, { sort: body.sort, formats: body.formats })
        sendJson(res, 200, { ok: true, ...listing })
        return
      }

      if (sub === '/match') {
        const matched = await this.matchNames(body.folder, body.query, { formats: body.formats })
        sendJson(res, 200, { ok: true, ...matched })
        return
      }

      if (sub === '/reveal') {
        const result = await this.revealFolder(body.folder)
        sendJson(res, 200, { ok: true, ...result })
        return
      }

      if (sub === '/groups') {
        const result = await this.saveGrouping(body.folder, body.groups)
        sendJson(res, 200, { ok: true, ...result })
        return
      }

      if (sub === '/cancel') {
        const job = this.cancelJob(body.id)
        if (!job) sendJson(res, 404, { ok: false, error: '找不到任务' })
        else sendJson(res, 200, { ok: true, job })
        return
      }

      if (sub === '/job') {
        const action = String(body.action || '')
        let job
        if (action === 'transfer') job = this.startTransferJob(body)
        else if (action === 'recycle') job = this.startRecycleJob(body)
        else if (action === 'stitch') job = this.startStitchJob(body)
        else if (action === 'batch-export') job = this.startBatchExportJob(body)
        else if (action === 'single-export') job = this.startSingleExportJob(body)
        else if (action === 'grouping') job = this.startGroupingJob(body)
        else if (action === 'face-grouping') job = await this.startFaceGroupingJob(body)
        else if (action === 'ai-selection') job = await this.startAiSelectionJob(body)
        else throw errorWithCode('未知任务类型：' + action, 'INVALID_ACTION')
        sendJson(res, 200, { ok: true, job: this.jobView(job) })
        return
      }

      if (sub === '/status' && method === 'POST') {
        const status = await this.status({ force: body.refresh === true })
        sendJson(res, 200, { ok: true, ...status })
        return
      }

      sendJson(res, 404, { ok: false, error: '未知接口：' + sub })
    } catch (error) {
      const status = error?.code === 'BODY_TOO_LARGE' ? 413 : 400
      sendJson(res, status, { ok: false, error: messageOf(error), code: error?.code || 'ERROR' })
    }
  }
}

export function createViewAndSelectorService(options) {
  return new ViewAndSelectorService(options)
}
