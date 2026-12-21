// 选片助手（DeepSeek Harness 插件）宿主半边。
// 注册 Web 工作台 API 与 agent 工具 photo_view_and_selector；图像操作由 lib/service.js 统一提供。

import { createViewAndSelectorService, API_PREFIX } from './lib/service.js'
import { createDshAiRequest } from './lib/ai-client.js'

export const name = 'photo-view-and-selector'
export const inject = ['tools', 'webServer', 'llm', 'attachments']

const TOOL_OUTPUT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    summary: { type: 'string' },
    details: { type: 'string' },
  },
  required: ['summary', 'details'],
}

const TOOL_PARAMETERS = {
  type: 'object',
  additionalProperties: false,
  properties: {
    action: {
      type: 'string',
      enum: ['status', 'list', 'match', 'transfer', 'recycle', 'stitch', 'export', 'export_single'],
      description: '要执行的操作：status 检查环境；list 列出图片；match 按文件名片段匹配；transfer 复制/移动；recycle 移入回收站；stitch 拼接缩略图；export 批量调整导出；export_single 单图调整导出。',
    },
    folder: { type: 'string', description: '图片所在的文件夹绝对路径（或可用 ~ 开头）。除 status 外必填。', default: '' },
    files: {
      type: 'array',
      items: { type: 'string' },
      description: '当前文件夹内的图片文件名（只写文件名，不含路径）。transfer、recycle、stitch、export 必填；不要传子目录或通配符。',
    },
    file: { type: 'string', description: 'export_single 使用的单个图片文件名。' },
    query: { type: 'string', description: 'match：以英文逗号或中文逗号分隔的文件名或片段。完整文件名优先，其次按包含匹配；每个片段最多匹配一张。' },
    operation: { type: 'string', enum: ['copy', 'move'], description: 'transfer：copy 复制（默认）或 move 移动。' },
    destination: { type: 'string', description: 'transfer：目标文件夹。省略时在源文件夹内新建编号最小的 <当前文件夹名>_筛选_XX，例如 张三_筛选_01。同名文件会被跳过，绝不覆盖。' },
    newFolder: { type: 'boolean', description: 'transfer：为 true 时即使给了 destination 也新建 <当前文件夹名>_筛选_XX；省略时仅在未给 destination 时新建。' },
    outputDir: { type: 'string', description: '导出输出文件夹；省略时使用源文件夹。' },
    outputName: { type: 'string', description: 'stitch 的输出文件名（不含后缀）；export_single 的输出文件名（不含后缀）。同名时自动追加序号。' },
    format: { type: 'string', enum: ['jpg', 'png'], description: '导出格式，默认 jpg（stitch 默认 png）。' },
    columns: { type: 'integer', description: 'stitch：每行缩略图列数，1–100；默认 4。总宽固定 3840。' },
    longEdge: { type: 'integer', description: 'export：等比缩放后的长边像素；省略则保持原分辨率。输入较小值会缩小，较大值会放大。' },
    maxSizeMB: { type: 'number', description: '导出单张文件大小上限（MB），仅 JPEG 通过品质二分逼近；PNG 无损忽略该值。省略则用最高品质。' },
    confirm: { type: 'boolean', description: 'recycle 必须显式传 true；否则拒绝执行。' },
    limit: { type: 'integer', description: 'list：最多返回多少个文件名，默认 80，范围 1–500。' },
    refresh: { type: 'boolean', description: 'status：重新探测 Python/Pillow/rawpy 环境。' },
    width: { type: 'integer', description: 'export_single：输出宽度（像素）；省略时使用原图宽。' },
    height: { type: 'integer', description: 'export_single：输出高度（像素）；省略时使用原图高。' },
    xCount: { type: 'integer', description: 'export_single：横向切片数量，默认 1。' },
    xGap: { type: 'integer', description: 'export_single：横向切片间隔（输出像素），默认 0。' },
    yCount: { type: 'integer', description: 'export_single：纵向切片数量，默认 1。' },
    yGap: { type: 'integer', description: 'export_single：纵向切片间隔（输出像素），默认 0。' },
    scale: { type: 'number', description: 'export_single：原图相对源像素的缩放，默认 1；与 angle 一起构成单图调整。' },
    angle: { type: 'number', description: 'export_single：顺时针旋转角度（度），默认 0。' },
    center: {
      type: 'object',
      additionalProperties: false,
      description: 'export_single：变换后的原图中心在场景坐标中的位置（像素）；默认原图中心。',
      properties: { x: { type: 'number' }, y: { type: 'number' } },
    },
    rect: {
      type: 'object',
      additionalProperties: false,
      description: 'export_single：场景坐标中的导出区域（轴对齐矩形，像素）；默认整张原图。',
      properties: {
        x: { type: 'number' }, y: { type: 'number' },
        w: { type: 'number' }, h: { type: 'number' },
      },
    },
  },
  required: ['action'],
}

function requireFolder(args) {
  if (typeof args.folder !== 'string' || !args.folder.trim()) throw new Error('缺少 folder：请传入图片文件夹的绝对路径')
}

function requireFiles(args) {
  if (!Array.isArray(args.files) || args.files.length === 0 || args.files.some((item) => typeof item !== 'string' || !item)) {
    throw new Error('缺少 files：请传入当前文件夹内的图片文件名数组')
  }
}

function statusDetails(status) {
  if (!status.ok) {
    return [
      '状态：未就绪',
      status.error || 'Python/Pillow 不可用',
      '修复：安装 Python 3.10+ 与 Pillow（pip install Pillow rawpy），或在插件配置中设置 pythonPath。',
    ].join('\n')
  }
  const py = status.python || {}
  return [
    `Python ${py.python || '?'}：${py.executable || '?'}`,
    `Pillow：${py.pillow || '未安装'}`,
    `rawpy：${py.rawpy || '未安装（RAW 不可用，普通图片不受影响）'}`,
    `普通图片：${status.supported?.common || ''}`,
    `RAW：${status.supported?.raw || ''}`,
    '工作台位置：DSH 左侧导航的「选片助手」图标。',
  ].join('\n')
}

function failureList(failed, limit = 12) {
  if (!Array.isArray(failed) || failed.length === 0) return ''
  const lines = failed.slice(0, limit).map((item) => `- ${item.name}：${item.error}`)
  if (failed.length > limit) lines.push(`- … 另有 ${failed.length - limit} 个失败`)
  return '\n失败：\n' + lines.join('\n')
}

export function createViewAndSelectorTool(service) {
  const actions = new Set(['status', 'list', 'match', 'transfer', 'recycle', 'stitch', 'export', 'export_single'])

  async function waitResult(job, signal) {
    try {
      const finished = await service.waitForJob(job.id, { signal })
      if (finished.status === 'error') throw new Error(finished.error || '任务失败')
      if (finished.status === 'cancelled') {
        const error = new Error('任务已取消')
        error.name = 'AbortError'
        throw error
      }
      return finished.result
    } catch (error) {
      if (error?.name === 'AbortError') {
        service.cancelJob(job.id)
        throw error
      }
      throw error
    }
  }

  return {
    name: 'photo_view_and_selector',
    description:
      '选片助手：在本机浏览图片文件夹（支持普通图片与 RAW）、按文件名匹配、把选中的图片复制/移动到新建的 <当前文件夹名>_筛选_XX 或指定文件夹、移入回收站、拼接缩略图，以及批量或单张调整导出。' +
      '写操作不会覆盖同名文件（自动跳过或追加序号）。移入回收站必须显式传 confirm:true；执行前确认用户已同意。' +
      '网页工作台与它共用同一套实现，适合让用户在 DSH 左侧「选片助手」里直观选片，或由你根据文件名批量整理。' +
      '网页工作台还支持调用 DeepSeek Flash 自动选片。',
    parameters: TOOL_PARAMETERS,
    output: {
      schema: TOOL_OUTPUT_SCHEMA,
      render: (_args, value) => [{ type: 'text', text: [value.summary, value.details].filter(Boolean).join('\n') }],
    },
    async execute(rawArgs, exec) {
      const args = rawArgs && typeof rawArgs === 'object' && !Array.isArray(rawArgs) ? rawArgs : {}
      const action = args.action
      if (!actions.has(action)) throw new Error('不支持的 action：' + String(action))
      const signal = exec?.signal

      if (action === 'status') {
        const status = await service.status({ force: args.refresh === true })
        return {
          summary: status.ok
            ? `选片助手就绪：Python ${status.python?.python}，Pillow ${status.python?.pillow}，rawpy ${status.python?.rawpy || '未安装'}`
            : '选片助手未就绪：' + (status.error || 'Python/Pillow 不可用'),
          details: statusDetails(status),
        }
      }

      requireFolder(args)

      if (action === 'list') {
        const listing = await service.listFolder(args.folder)
        const limitRaw = Number(args.limit ?? 80)
        const limit = Number.isFinite(limitRaw) ? Math.max(1, Math.min(500, Math.trunc(limitRaw))) : 80
        const names = listing.images.slice(0, limit).map((item) => item.name)
        const more = listing.total > limit ? `\n… 其余 ${listing.total - limit} 个文件已省略；可调用 match 精确查找。` : ''
        return {
          summary: `${listing.folder}：共 ${listing.total} 张图片（普通 ${listing.counts.common}，RAW ${listing.counts.raw}）`,
          details: names.length ? names.join('\n') + more : '该文件夹没有受支持的图片。',
        }
      }

      if (action === 'match') {
        const matched = await service.matchNames(args.folder, args.query || '')
        const unmatchedNote = matched.unmatched.length ? '\n未匹配：' + matched.unmatched.join('、') : ''
        return {
          summary: `匹配到 ${matched.matched.length} / ${matched.tokens.length} 个输入项`,
          details: matched.matched.length
            ? matched.matched.join('\n') + unmatchedNote
            : '没有匹配到任何文件。' + unmatchedNote,
        }
      }

      if (action === 'transfer') {
        requireFiles(args)
        const operation = args.operation === 'move' ? 'move' : 'copy'
        const newFolder = args.newFolder === true || !args.destination
        const job = service.startTransferJob({
          folder: args.folder, files: args.files, operation,
          destination: newFolder ? undefined : args.destination,
          newFolder,
        })
        const result = await waitResult(job, signal)
        const skipped = Array.isArray(result.skipped) && result.skipped.length
          ? `\n跳过（目标已存在同名文件，未覆盖）：${result.skipped.slice(0, 20).join('、')}${result.skipped.length > 20 ? ` … 等 ${result.skipped.length} 个` : ''}`
          : ''
        return {
          summary: `已${result.verb} ${result.succeeded} / ${result.total} 个文件到 ${result.targetDir}`,
          details: `源文件夹：${args.folder}${skipped}${failureList(result.failed)}`,
        }
      }

      if (action === 'recycle') {
        requireFiles(args)
        if (args.confirm !== true) throw new Error('移入回收站需要显式传入 confirm:true；请确认用户已同意后再执行')
        const job = service.startRecycleJob({ folder: args.folder, files: args.files, confirm: true })
        const result = await waitResult(job, signal)
        return {
          summary: `已移入回收站 ${result.succeeded} / ${result.total} 个文件`,
          details: failureList(result.failed) || `源文件夹：${args.folder}`,
        }
      }

      if (action === 'stitch') {
        requireFiles(args)
        const job = service.startStitchJob({
          folder: args.folder, files: args.files, columns: args.columns ?? 4,
          outputDir: args.outputDir, outputName: args.outputName, format: args.format || 'png',
        })
        const result = await waitResult(job, signal)
        return {
          summary: `已导出拼接缩略图（${result.width} × ${result.height}）到 ${result.outPath}`,
          details: `成功拼接 ${result.succeeded} / ${result.total} 张。${failureList(result.failed)}`,
        }
      }

      if (action === 'export') {
        requireFiles(args)
        const job = service.startBatchExportJob({
          folder: args.folder, files: args.files, outputDir: args.outputDir,
          format: args.format || 'jpg', longEdge: args.longEdge, maxSizeMB: args.maxSizeMB,
        })
        const result = await waitResult(job, signal)
        return {
          summary: `已导出 ${result.succeeded} / ${result.total} 张图片到 ${result.targetDir}`,
          details: `文件：\n${(result.files || []).slice(0, 40).join('\n')}${(result.files || []).length > 40 ? `\n… 另有 ${result.files.length - 40} 个` : ''}${failureList(result.failed)}`,
        }
      }

      if (action === 'export_single') {
        if (typeof args.file !== 'string' || !args.file) throw new Error('缺少 file：请传入单个图片文件名')
        const job = service.startSingleExportJob({
          folder: args.folder, file: args.file, outputDir: args.outputDir,
          outputStem: args.outputName, format: args.format || 'jpg',
          width: args.width, height: args.height,
          xCount: args.xCount ?? 1, xGap: args.xGap ?? 0, yCount: args.yCount ?? 1, yGap: args.yGap ?? 0,
          maxSizeMB: args.maxSizeMB, center: args.center, rect: args.rect, scale: args.scale, angle: args.angle,
        })
        const result = await waitResult(job, signal)
        return {
          summary: `已导出 ${result.succeeded} 张图片到 ${result.targetDir}`,
          details: `输出文件：\n${(result.files || []).slice(0, 20).join('\n')}${(result.files || []).length > 20 ? `\n… 另有 ${result.files.length - 20} 个` : ''}${failureList(result.failed)}`,
        }
      }

      throw new Error('未实现的 action：' + String(action))
    },
  }
}

export function apply(ctx, config = {}) {
  const pythonPath = config && typeof config.pythonPath === 'string' ? config.pythonPath : ''
  const service = createViewAndSelectorService({
    pythonPath,
    logger: console,
    aiRequest: createDshAiRequest(ctx),
  })

  ctx.effect(() => ctx.webServer.register({
    kind: 'prefix',
    path: API_PREFIX,
    handler: (req, res) => {
      let pathname
      try {
        pathname = new URL(req.url || '/', 'http://localhost').pathname
      } catch {
        res.writeHead(400, { 'content-type': 'application/json; charset=utf-8' })
        res.end(JSON.stringify({ ok: false, error: '无效的请求地址' }))
        return
      }
      Promise.resolve(service.handleApi(req, res, pathname)).catch((error) => {
        if (!res.headersSent) {
          res.writeHead(500, { 'content-type': 'application/json; charset=utf-8' })
          res.end(JSON.stringify({ ok: false, error: error?.message || String(error) }))
        } else {
          res.destroy()
        }
      })
    },
  }), 'photo-view-and-selector: API')

  ctx.effect(() => ctx.tools.register(createViewAndSelectorTool(service)), 'photo-view-and-selector: agent tool')

  ctx.effect(() => () => {
    for (const job of service.jobs.values()) {
      if (job.status === 'running') {
        try { job.controller?.abort() } catch { /* ignore */ }
      }
    }
    service.jobs.clear()
  }, 'photo-view-and-selector: cancel jobs on unload')
}
