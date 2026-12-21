// 自动选片使用的 DeepSeek Flash 请求适配：通过 DSH 的 llm / attachments 服务调用模型。
// 此文件不读取或保存任何 API key；模型路由和认证由 DSH 的模型提供方负责。

function abortError() {
  const error = new Error('已取消')
  error.name = 'AbortError'
  return error
}

function serviceOf(ctx, name) {
  if (!ctx) return undefined
  if (typeof ctx.get === 'function') {
    try {
      const value = ctx.get(name)
      if (value !== undefined) return value
    } catch { /* fall through to the direct property */ }
  }
  return ctx[name]
}

export function createDshAiRequest(ctx) {
  let routePromise = null
  let selectedProvider = ''

  const resolveRoute = async (llm) => {
    if (routePromise) return routePromise
    routePromise = (async () => {
      let preferred = selectedProvider
      if (!preferred) {
        try {
          const selection = serviceOf(ctx, 'agentDefaultModel')?.currentSelection?.()
          if (selection && selection.model === 'deepseek-flash' && typeof selection.provider === 'string') {
            preferred = selection.provider
          }
        } catch { /* optional default-route hint */ }
      }
      const providers = await llm.listProviders()
      const ordered = [...providers].sort((left, right) => (
        (left.id === preferred ? 0 : 1) - (right.id === preferred ? 0 : 1)
      ))
      const checked = []
      for (const provider of ordered) {
        if (!provider || typeof provider.id !== 'string') continue
        try {
          const models = await llm.listModels(provider.id)
          const model = models.find((entry) => entry.id === 'deepseek-flash')
          if (!model) continue
          if (Array.isArray(model.inputModalities) && !model.inputModalities.includes('image')) continue
          selectedProvider = provider.id
          return { provider: provider.id, model: 'deepseek-flash' }
        } catch (error) {
          checked.push(`${provider.id}: ${error?.message || String(error)}`)
        }
      }
      throw new Error(
        '没有找到支持图片识别的 deepseek-flash 模型。请先在 DSH 的模型设置中登录 DeepSeek 账号或配置 DeepSeek API Key。'
        + (checked.length ? `（${checked.join('；')}）` : ''),
      )
    })()
    try {
      return await routePromise
    } catch (error) {
      routePromise = null
      throw error
    }
  }

  return async function aiRequest({ prompt, images, signal, maxTokens } = {}) {
    if (signal?.aborted) throw abortError()
    const llm = serviceOf(ctx, 'llm')
    const attachments = serviceOf(ctx, 'attachments')
    if (!llm || typeof llm.stream !== 'function') throw new Error('当前环境没有可用的模型服务，无法自动选片。')
    if (!attachments || typeof attachments.saveImages !== 'function') throw new Error('当前环境没有可用的图片附件服务，无法自动选片。')
    if (!Array.isArray(images) || images.length === 0) throw new Error('自动选片请求中没有图片。')
    const route = await resolveRoute(llm)
    if (signal?.aborted) throw abortError()

    // Attachment admission allows a smaller per-message batch (default 20), while the
    // model request itself accepts up to 600 images. Store in chunks and send one request.
    const chunkSize = Math.max(1, Number(attachments.imageLimits?.maxImagesPerMessage) || 20)
    const refs = []
    for (let offset = 0; offset < images.length; offset += chunkSize) {
      if (signal?.aborted) throw abortError()
      const chunk = images.slice(offset, offset + chunkSize)
      const saved = await attachments.saveImages(chunk.map((image) => ({
        data: image.bytes, mediaType: image.mime || 'image/jpeg', name: image.name,
      })))
      refs.push(...saved)
    }
    if (signal?.aborted) throw abortError()
    const content = [{ type: 'text', text: String(prompt || '') }]
    for (let index = 0; index < refs.length; index += 1) {
      content.push({ type: 'text', text: `[${index + 1}] ${images[index].name}` })
      content.push({ type: 'image', attachment: refs[index] })
    }
    const options = {
      provider: route.provider,
      model: route.model,
      messages: [{ role: 'user', content }],
      reasoningEffort: 'off',
      temperature: 0,
      maxTokens: Math.max(256, Math.min(32000, Number(maxTokens) || 2000)),
      ...(signal ? { signal } : {}),
    }
    let text = ''
    let usage = null
    let finish = null
    for await (const chunk of llm.stream(options)) {
      if (signal?.aborted) throw abortError()
      if (!chunk) continue
      if (chunk.type === 'text-delta') text += chunk.text || ''
      else if (chunk.type === 'usage') usage = chunk.usage || usage
      else if (chunk.type === 'finish') finish = chunk.reason || null
    }
    if (signal?.aborted) throw abortError()
    if (finish && finish.kind === 'aborted') throw abortError()
    if (finish && finish.kind === 'error') {
      throw new Error(`DeepSeek Flash 调用失败：${finish.failure?.message || '模型服务返回错误'}`)
    }
    if (finish && finish.kind === 'max-tokens') {
      throw new Error('DeepSeek Flash 的输出被截断，请减少单次对比图片数量或需要选中的图片数量后重试。')
    }
    if (!text.trim()) throw new Error('DeepSeek Flash 没有返回选片结果。')
    return { text: text.trim(), usage, finish: finish?.kind || null }
  }
}
