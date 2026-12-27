window.__ModuleLoader__.load({
  id: 'dsh-photo-view-and-selector',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useState, useEffect, useRef, useMemo, useLayoutEffect, useCallback } = React

    const NS = 'photoViewAndSelector'
    const PANEL_ID = 'photo-view-and-selector'
    const API_PREFIX = '/photo-view-and-selector/api'
    const PREFS_KEY = 'dsh-photo-view-and-selector:prefs:v1'
    const MIN_COLUMNS = 10
    const WHEEL_FIXED_STEP = 45
    const ZOOM_LEVELS = [0.10, 0.12, 0.145, 0.175, 0.21, 0.255, 0.31, 0.47, 0.58, 0.82, 1.00, 1.25, 1.55, 1.90, 2.40, 3.00, 4.00]
    const SINGLE_COLUMN_ZOOM_INDEX = ZOOM_LEVELS.findIndex((zoom) => zoom >= 0.55)
    const GROUPING_TIER_IDS = ['strict', 'standard', 'loose']
    const LEGACY_GROUPING_TIER_IDS = { high: 'strict', medium: 'standard', low: 'loose' }
    const LEGACY_GROUPING_TIER_SOURCE = { strict: 'high', standard: 'medium', loose: 'low' }
    const DEFAULT_GROUPING_TIERS = {
      strict: { dThreshold: 18, aThreshold: 22, aspectTolerance: 0.06, correlationThreshold: 0.70 },
      standard: { dThreshold: 25, aThreshold: 30, aspectTolerance: 0.10, correlationThreshold: 0.50 },
      loose: { dThreshold: 35, aThreshold: 40, aspectTolerance: 0.16, correlationThreshold: 0.32 },
    }
    const GROUPING_TIER_META = [
      { id: 'strict', label: '严格' },
      { id: 'standard', label: '标准' },
      { id: 'loose', label: '宽松' },
    ]
    const GROUPING_PARAM_HELP = {
      dThreshold: 'dHash 阈值（0–64）：比较相邻像素的明暗变化，数值为两张图允许不同的位数；越大越容易归为同组。',
      aThreshold: 'aHash 阈值（0–64）：比较灰度缩略图各区域相对平均亮度的明暗分布，数值为两张图允许不同的位数；越大越容易归为同组。',
      aspectTolerance: '宽高比容差（0–100%）：两张图宽高比允许相差的最大相对比例；越大越容易归为同组。',
      correlationThreshold: '相关系数下限（0–1）：标准化灰度缩略图整体明暗布局的 Pearson 相关系数最低要求；越小越容易归为同组。',
    }
    const DEFAULT_FACE_GROUPING = {
      faceThreshold: 0.45, faceDetScore: 0.55, minFaceSize: 32,
      bodyEnabled: true, bodyReidThreshold: 0.65, bodyDetScore: 0.45,
      continuityEnabled: true, continuityMaxGap: 5, continuityThreshold: 0.50,
    }
    const FACE_PARAM_HELP = {
      faceThreshold: 'ArcFace 人脸匹配阈值（0–1）：同一人物两张脸的余弦相似度最低要求；越高越严格，越不容易把相似的人误合并。',
      faceDetScore: 'ArcFace 人脸检测最低置信度（0–1）：低于该值的脸会被忽略；越高只保留更可靠、更清晰的正脸。',
      minFaceSize: '最小人脸尺寸（像素）：人脸框短边小于该值时不参与识别；合影中的小脸可适当调低。',
      bodyReidThreshold: '人体 ReID 匹配阈值（0–1）：根据衣着、体态等人体外观把无脸/背影关联到人物的余弦相似度最低要求；越高越严格。',
      bodyDetScore: '人体检测最低置信度（0–1）：低于该值的人体框不会用于 ReID 匹配；越高越保守。',
      continuityMaxGap: '连续拍摄最大间隔（张）：同一人物前后两个 ArcFace 人脸锚点之间，最多尝试补全多少张中间照片；超过则不做连续推断。',
      continuityThreshold: '连续补全人体外观阈值（0–1）：在前后人脸锚点之间推断中间背影时使用的较低人体相似度下限；越低越积极，也更容易误关联。',
    }
    const IMAGE_SORT_OPTIONS = [
      { id: 'name', label: '按文件名排序' },
      { id: 'exif', label: '按EXIF时间排序' },
      { id: 'mtime', label: '按文件更改时间排序' },
      { id: 'size', label: '按文件大小排序' },
    ]
    const IMAGE_FORMAT_OPTIONS = [
      { id: 'raw', label: 'RAW' },
      { id: 'jpg', label: 'JPG' },
      { id: 'png', label: 'PNG' },
      { id: 'other', label: '其他' },
    ]
    const DEFAULT_IMAGE_FORMATS = { raw: true, jpg: true, png: true, other: true }
    const DEFAULT_PREFS = {
      prefsVersion: 6, lastFolder: '', zoomIndex: 0, previewEdge: 1280,
      previewWorkers: 4, hqWorkers: 2, previewCacheSize: 80, loadAllThumbnails: false,
      exportFormat: 'jpg', exportMaxMB: '', exportLongEdge: '', lastOutputDir: '', recentFolders: [],
      groupingTier: 'standard', groupingTiers: DEFAULT_GROUPING_TIERS, aiBatchSize: 50, faceGrouping: DEFAULT_FACE_GROUPING,
      imageSort: 'name', imageFormats: DEFAULT_IMAGE_FORMATS,
    }

    // 浏览器端文案以中文原文为 key；en 提供英文，zh 直接从 en 的 key 生成。
    // 未列入 EN 的 key 会原样显示中文，仍然可读。
    const EN = {
      '选片助手': 'Photo View and Selector',
      '浏览、勾选、整理与导出，一个工作台完成。': 'Browse, pick, organize, and export in one workbench.',
      '图片文件夹路径': 'Image folder path',
      '例如 D:\\Photos\\旅行 或 /home/me/photos': 'e.g. D:\\Photos\\trip or /home/me/photos',
      '打开': 'Open',
      '选择文件夹…': 'Choose folder…',
      '图像服务就绪': 'Imaging service ready',
      '环境未就绪': 'Setup needed',
      '设置': 'Settings',
      '共 {total} 张 · 普通 {common} · RAW {raw}': '{total} images · {common} standard · {raw} RAW',
      '按文件名匹配，多个用逗号分隔': 'Match filenames, separated by commas',
      '匹配': 'Match',
      '全选': 'Select all',
      '全不选': 'Clear',
      '已选 {count} / {total} 张': '{count} of {total} selected',
      '未选择': 'None selected',
      '减少列数（放大）': 'Zoom in (fewer columns)',
      '增加列数（缩小）': 'Zoom out (more columns)',
      '放大': 'Zoom in',
      '缩小': 'Zoom out',
      '复制到筛选': 'Copy to new filter folder',
      '移动到筛选': 'Move to new filter folder',
      '复制到…': 'Copy to…',
      '移动到…': 'Move to…',
      '移入回收站': 'Move to Recycle Bin',
      '拼接缩略图': 'Stitch thumbnails',
      '图片调整导出': 'Adjust & export',
      '正在读取文件夹…': 'Reading folder…',
      '还没有打开图片文件夹': 'No folder open',
      '在上方粘贴或选择图片文件夹，按 Enter 开始读取。': 'Paste or choose an image folder above, then press Enter to load it.',
      '粘贴或输入图片文件夹路径，按 Enter 开始读取': 'Paste or type an image folder path, then press Enter to load it.',
      '按文件名匹配 (Enter)': 'Match filenames (Enter)',
      '全选 (Ctrl+A)': 'Select all (Ctrl+A)',
      '全不选 (Esc)': 'Clear selection (Esc)',
      '选择图片文件夹': 'Choose an image folder',
      '打开设置': 'Open settings',
      '重新检测 Python/Pillow/rawpy 环境': 'Recheck the Python/Pillow/rawpy environment',
      '关闭 (Esc)': 'Close (Esc)',
      '取消当前任务': 'Cancel the current task',
      '复制到筛选（新建 当前文件夹名_筛选_XX）': 'Copy to a new <current folder name>_筛选_XX folder',
      '移动到筛选（新建 当前文件夹名_筛选_XX）': 'Move to a new <current folder name>_筛选_XX folder',
      '新建目录': 'New folder',
      'Ctrl + 滚轮缩放 · 双击图片放大单列': 'Ctrl + wheel to zoom · double-click an image for single-column view',
      '单击勾选 · Shift+单击范围选择 · 双击放大单列': 'Click to select · Shift+click for range · Double-click to zoom to one column',
      '此文件夹没有受支持的图片': 'No supported images in this folder',
      '支持 JPG、PNG、BMP、GIF、TIFF、WEBP 与常见 RAW 格式。': 'Supports JPG, PNG, BMP, GIF, TIFF, WEBP, and common RAW formats.',
      '重新检测': 'Check again',
      '关闭': 'Close',
      '确定': 'OK',
      '取消': 'Cancel',
      '保存设置': 'Save settings',
      '还原': 'Reset',
      '开始导出': 'Start export',
      '还原为初始': 'Reset to original',
      '已选': 'Selected',
      '未选': 'Not selected',
      '读取失败': 'Failed to load',
      'RAW': 'RAW',
      'Ctrl + 滚轮缩放': 'Ctrl + wheel to zoom',
      '取消任务': 'Cancel task',
      '任务已取消': 'Task cancelled',
      '任务失败': 'Task failed',
      '没有选中图片，请先勾选或按文件名匹配。': 'No images selected. Pick some or match by filename first.',
      '请先打开图片文件夹。': 'Open an image folder first.',
      '当前环境没有可用的文件夹选择器，请直接输入路径。': 'No folder picker is available here. Type a path instead.',
      '已有任务正在进行，请稍候。': 'Another task is running. Please wait.',
      '未匹配：{names}': 'Unmatched: {names}',
      '已处理 {count} / {total} 个文件': 'Processed {count} of {total} files',
      '1 列 · {pct}': '1 column · {pct}',
      '{cols} 列': '{cols} columns',
      '复制': 'Copy',
      '移动': 'Move',
      '文件名': 'File name',
      '留空表示按最高品质导出': 'Empty = highest quality',
      '没有匹配到文件': 'No files matched',
      '文件名匹配未找到任何文件。': 'Filename matching found no files.',
      '无法读取完整图片：{name}': 'Could not load the full image: {name}',
      // settings
      '缩略图最长边': 'Thumbnail max edge',
      '缩略图按此尺寸降采样加载；越大越清晰，也更占内存。': 'Thumbnails are downscaled to this edge; larger is sharper and uses more memory.',
      '默认导出格式': 'Default export format',
      '默认文件大小上限（MB）': 'Default size limit (MB)',
      '留空表示按最高品质导出。': 'Leave empty for highest quality.',
      '默认长边像素（批量导出）': 'Default long edge (batch export)',
      '留空表示不调整分辨率。': 'Leave empty to keep the original resolution.',
      '图片排序方式': 'Image sort order',
      '按文件名排序': 'Sort by filename',
      '按EXIF时间排序': 'Sort by EXIF time',
      '按文件更改时间排序': 'Sort by file modified time',
      '按文件大小排序': 'Sort by file size',
      '文件名按 A→Z；EXIF 时间和文件更改时间按从旧到新；文件大小按从小到大排序。': 'Filenames sort A→Z; EXIF and file-modified times sort oldest to newest; file sizes sort smallest to largest.',
      '按EXIF时间排序时，优先读取 DateTimeOriginal，其次 DateTimeDigitized 和 DateTime；没有可用 EXIF 时回退到文件更改时间。': 'EXIF sorting prefers DateTimeOriginal, then DateTimeDigitized and DateTime; files without usable EXIF fall back to their modified time.',
      '文件格式': 'File formats',
      '其他': 'Other',
      '选择打开文件夹后显示的图片格式；至少保留一种。其他包括 BMP、GIF、TIFF、WebP。': 'Choose the formats shown after opening a folder; keep at least one selected. Other covers BMP, GIF, TIFF and WebP.',
      '至少选择一种图片格式。': 'Keep at least one image format selected.',
      '当前格式筛选下没有图片': 'No images match the selected formats',
      '请调整全局设置中的“文件格式”勾选。': 'Adjust the File formats choices in global Settings.',
      '图像服务': 'Imaging service',
      'Python': 'Python',
      'Pillow': 'Pillow',
      'RAW 解码（rawpy）': 'RAW decoding (rawpy)',
      '未安装': 'not installed',
      '正常': 'OK',
      '普通图片可用 · RAW 未启用': 'Standard images ready · RAW disabled',
      '未安装 rawpy：RAW 图片无法解码，普通图片可正常使用。': 'rawpy is not installed: RAW images cannot be decoded, but standard images work normally.',
      '需要 rawpy 才能读取 RAW': 'rawpy is required to read RAW files',
      '变换': 'Transform',
      '缩放 (%)': 'Scale (%)',
      '旋转 (°)': 'Rotation (°)',
      '中心 X': 'Center X',
      '中心 Y': 'Center Y',
      '可直接输入缩放、旋转和中心坐标，与拖动预览等效。': 'Enter scale, rotation, and center coordinates directly; equivalent to dragging the preview.',
      '成功 {succeeded} · 跳过 {skipped} · 失败 {failed}（共 {total} 项）': 'Succeeded {succeeded} · skipped {skipped} · failed {failed} (of {total})',
      '已完成的更改不会回滚。': 'Completed changes are not rolled back.',
      '正在取消…': 'Cancelling…',
      '无法获取任务状态，正在重试…': 'Could not read task status. Retrying…',
      '环境正常；缩略图、搬运与导出均可用。': 'Ready; thumbnails, file operations, and exports are available.',
      'RAW 解码不可用，普通图片仍可正常使用。': 'RAW decoding is unavailable; standard images still work.',
      '未找到 Python 或 Pillow。请安装 Python 3.10+ 与 Pillow，或在插件配置里设置 pythonPath。': 'Python or Pillow was not found. Install Python 3.10+ and Pillow, or set pythonPath in the plugin config.',
      '重新检测环境': 'Recheck environment',
      '插件偏好保存在浏览器本地，不影响全局 DSH 配置。': 'These preferences are stored locally in this browser, not in global DSH configuration.',
      '预览并行数': 'Preview workers',
      '完整画质并行数': 'Full-quality workers',
      '缩略图缓存数量': 'Thumbnail cache size',
      '打开文件夹后加载全部缩略图': 'Load all thumbnails after opening',
      '网格缩略图默认 4 个并行、完整画质默认 2 个并行；数值越大越快，占用的内存也越多。': 'Grid previews default to 4 workers and full-quality loads to 2; higher values are faster but use more memory.',
      '按 CPU 核心数限制时以本机核心数为上限。': 'When capped by CPU cores, the local core count is the upper bound.',
      '默认缩略图缓存数量；超出后优先淘汰离可视区域最远的缩略图。': 'Default thumbnail cache size; the farthest thumbnails from the viewport are evicted first.',
      '适合小文件夹或希望滚动时不再解码的场景；会保留全部缩略图到内存。': 'Good for small folders or avoiding re-decodes while scrolling; keeps all thumbnails in memory.',
      '完整画质缓存最多保留 3 张。': 'Up to 3 full-quality images are kept in memory.',
      '正在加载 {done} / {total} 张缩略图': 'Loading {done} of {total} thumbnails',
      '正在加载 {done} / {total} 张完整图片': 'Loading {done} of {total} full-quality images',
      '预览并行数需为 1–8 的整数。': 'Preview workers must be an integer from 1 to 8.',
      '完整画质并行数需为 1–4 的整数。': 'Full-quality workers must be an integer from 1 to 4.',
      '缩略图缓存数量需为 8–2000 的整数。': 'Thumbnail cache size must be an integer from 8 to 2000.',
      // target folder
      '复制到指定文件夹': 'Copy to folder',
      '移动到指定文件夹': 'Move to folder',
      '目标文件夹': 'Destination folder',
      '输入或选择目标文件夹；不存在的文件夹会自动创建。同名文件会跳过，不覆盖。': 'Enter or choose a destination; missing folders are created. Files with the same name are skipped, never overwritten.',
      '请选择目标文件夹。': 'Choose a destination folder.',
      '目标文件夹不能与当前文件夹相同。': 'The destination cannot be the current folder.',
      // recycle
      '确定将选中的 {count} 个文件移入系统回收站吗？': 'Move the {count} selected files to the system Recycle Bin?',
      '可在系统回收站中恢复；DSH 选片助手不会永久删除它们。': 'You can restore them from the Recycle Bin; Photo View and Selector does not permanently delete them.',
      // stitch
      '将把 {count} 张选中图片按当前网格的 {cols} 列拼接，总宽 3840px，并在底部保留原作署名。': 'Stitches {count} selected images into {cols} columns at 3840px wide, keeping the original credit line at the bottom.',
      '预计尺寸：{w} × {h} 像素': 'Estimated size: {w} × {h} px',
      '输出格式': 'Output format',
      '输出文件夹': 'Output folder',
      '文件名（不含后缀）': 'File name (without extension)',
      '同名文件会自动追加 (1)、(2)…，不会覆盖。': 'Existing files get (1), (2)…; nothing is overwritten.',
      '拼接图尺寸过大（{w} × {h}）。请减少选中数量，或增加列数后再导出。': 'Stitched image is too large ({w} × {h}). Select fewer images or use more columns.',
      '例如 旅行_精选': 'e.g. trip_selects',
      // batch
      '批量图片调整导出': 'Batch adjust & export',
      '已选 {count} 张图片。文件名沿用原文件名，同名自动追加序号。': '{count} images selected. Output keeps original filenames, adding a suffix on conflict.',
      '长边像素': 'Long edge (px)',
      '留空保持原分辨率；输入后每张图的最长边缩放到该值。': 'Leave empty to keep the resolution, or scale each image so its long edge matches this value.',
      '文件大小上限（MB）': 'Size limit (MB)',
      'JPG 通过品质控制体积；PNG 无损，忽略该限制。': 'JPEG uses quality to approach this limit; PNG is lossless and ignores it.',
      '请输入正整数。': 'Enter a positive integer.',
      '文件大小请输入正数（MB）。': 'Size limit must be a positive number in MB.',
      '请输入输出文件夹。': 'Enter an output folder.',
      // single export
      '单张图片调整导出': 'Adjust & export one image',
      '分辨率': 'Resolution',
      '宽': 'Width',
      '高': 'Height',
      '等比': 'Lock aspect',
      '取消等比后可分别设置宽高，导出区域会同步改变长宽比。': 'Unlock to set width and height separately; the export area follows the new aspect ratio.',
      '切片': 'Slices',
      'X 数量': 'X count',
      'X 间隔': 'X gap',
      'Y 数量': 'Y count',
      'Y 间隔': 'Y gap',
      '数量 ≥ 1，间隔 ≥ 0（单位 px）；默认 1×1 即不切分。': 'Counts ≥ 1, gaps ≥ 0 (px); the default 1×1 does not slice.',
      '目标格式': 'Target format',
      '文件大小': 'File size',
      '不超过': 'Up to',
      '留空则按最高品质导出': 'Empty = highest quality',
      '输出文件': 'Output file',
      '文件夹': 'Folder',
      '请选择输出文件夹。': 'Choose an output folder.',
      '同名文件自动追加序号；切片时会在输出文件夹下新建以原图命名的子文件夹。': 'Existing names get a suffix; when slicing, a subfolder named after the source image is created inside the output folder.',
      '分辨率请输入正整数。': 'Width and height must be positive integers.',
      '切片数量需 ≥1，间隔需 ≥0。': 'Slice counts must be ≥ 1 and gaps ≥ 0.',
      '切片间隔过大，单张尺寸不足 1px，请减小间隔或数量。': 'Slice gaps are too large: each piece would be under 1px. Reduce gaps or counts.',
      '请输入文件名。': 'Enter a file name.',
      '文件名不能包含 \\ / : * ? " < > | 字符。': 'A file name cannot contain \\ / : * ? " < > |.',
      '原图未完全覆盖导出图': 'The source does not fully cover the export area',
      '原图已覆盖导出图': 'The source covers the export area',
      '未覆盖区域将以白色填充。': 'Uncovered areas will be filled white.',
      '未覆盖区域将显示为透明底色。': 'Uncovered areas will be transparent.',
      '原图未完全覆盖导出图。是否仍要导出？': 'The source does not fully cover the export area. Export anyway?',
      '仍然导出': 'Export anyway',
      '正在加载完整图片…': 'Loading full-resolution image…',
      '拖动四角锚点：缩放 / 拖动四边中点：旋转 / 左键拖动：移动图片 / 滚轮：缩放查看 / 右键拖动：移动查看范围': 'Drag corners to scale · drag edge midpoints to rotate · left-drag to move the image · wheel to zoom · right-drag to pan the view',
      '导出区域': 'Export area',
      // outcome
      '操作完成': 'Done',
      '导出完成': 'Export complete',
      '复制完成': 'Copy complete',
      '移动完成': 'Move complete',
      '目标文件夹：{path}': 'Destination: {path}',
      '已导出 {count} 张图片到：': 'Exported {count} images to:',
      '{verb}完成：{count} 个文件': '{verb} complete: {count} files',
      '跳过 {count} 个同名文件（未覆盖）：': 'Skipped {count} name conflicts (not overwritten):',
      '失败 {count} 个：': 'Failed: {count}',
      '在文件管理器中打开': 'Open in file manager',
      '在选片助手中打开': 'Open in Photo View and Selector',
      '输出文件：{path}': 'Output file: {path}',
      '已有 {count} 项未显示。': '{count} more not shown.',
      '文件列表': 'Files',
      '刚才的任务已结束。': 'The task has finished.',
      // job titles
      '正在复制 {count} 个文件': 'Copying {count} files',
      '正在移动 {count} 个文件': 'Moving {count} files',
      '正在移入回收站（{count} 个文件）': 'Moving {count} files to Recycle Bin',
      '正在拼接 {count} 张缩略图': 'Stitching {count} thumbnails',
      '正在导出 {count} 张图片': 'Exporting {count} images',
      '正在导出单张图片': 'Exporting the edited image',
      '正在处理…': 'Working…',
      '操作失败': 'Operation failed',
      // similar-image grouping
      '选择这一组': 'Select this group',
      '取消选择这一组': 'Deselect this group',
      '选择第 {index} 组的全部图片': 'Select all images in group {index}',
      '正在分析相似图片（{count} 张）': 'Analyzing similar images ({count})',
      '正在分析相似图片': 'Analyzing similar images',
      '请先打开包含图片的文件夹。': 'Open a folder containing images first.',
      '相似图片分组完成：共 {count} 组。': 'Similar-image grouping finished: {count} groups.',
      '已取消相似图片分组。': 'Similar-image grouping cancelled.',
      '相似图片分组失败': 'Similar-image grouping failed',
      '分组已结束，但当前文件夹已改变。': 'Grouping finished, but the current folder has changed.',
      '有 {count} 张图片读取失败，已各自单独分组。': '{count} images could not be read and were placed in their own groups.',
      '正在读取并预处理图片…': 'Reading and preprocessing images…',
      '取消分类': 'Cancel grouping',
      '后台运行': 'Run in background',
      '正在准备…': 'Preparing…',
      '{done} / {total} · {percent}%': '{done} / {total} · {percent}%',
      '将对当前文件夹的全部 {total} 张图片重新读取并预处理：转为灰度、保持宽高比缩放，按 2%–98% 分位裁剪高光与阴影，再做零均值、单位标准差归一化，最后比较 dHash、aHash 与标准化灰度缩略图的相关系数。重新分组会替换已有分组（包括手动调整）；对比在后台线程中进行，请稍候。': 'All {total} images in this folder will be read again and preprocessed: converted to grayscale, scaled with aspect ratio preserved, exposure-clipped at the 2nd–98th percentiles, standardized to zero mean and unit standard deviation, then compared using dHash, aHash, and normalized grayscale thumbnail correlation. Regrouping replaces existing groups, including manual edits; comparison runs on background threads, so please wait.',
      '完成后会按组显示横线与分组复选框，并重新加载已选中的图片。': 'When finished, groups will be separated by rules with group checkboxes, and selected images will be reloaded.',
      '复制到新筛选': 'Copy to new filter',
      '复制到文件夹': 'Copy to folder',
      '移动到新筛选': 'Move to new filter',
      '移动到文件夹': 'Move to folder',
      '复制到新筛选（新建 当前文件夹名_筛选_XX 文件夹）': 'Copy to a new filter folder (<current folder name>_筛选_XX with the lowest free number)',
      '移动到新筛选（新建 当前文件夹名_筛选_XX 文件夹）': 'Move to a new filter folder (<current folder name>_筛选_XX with the lowest free number)',
      '分组到新组': 'Group into new group',
      '分组到指定组': 'Group into chosen group',
      '将选中图片移到新建的分组（放到最下方）': 'Move selected images into a new group at the bottom',
      '选择后在目标分组横线处点击「到该组」': 'After selecting, click “To this group” on the target group rule',
      '点击取消选择目标分组': 'Click to cancel choosing a target group',
      '到该组': 'To this group',
      '未分组 · {count} 张': 'Ungrouped · {count} images',
      '第 {index} 组 共 {count} 张': 'Group {index} · {count} images',
      '已创建新分组（{count} 张）。': 'Created a new group ({count} images).',
      '已将 {count} 张图片移到目标组。': 'Moved {count} images to the target group.',
      '没有可显示的分组。': 'No saved groups to show.',
      '相似图片分组…': 'Group similar images…',
      '相似图片分组': 'Group similar images',
      '关闭分组': 'Close groups',
      '打开相似图片分组对话框，可使用上次分组或重新分组': 'Open the similar-image grouping dialog to use the last grouping or regroup',
      '关闭当前分组视图；分组记录仍保留在 dsh-photo-view-and-selector-output.json 中': 'Close the current grouped view; the grouping record remains in dsh-photo-view-and-selector-output.json',
      '选择相似度档位': 'Choose a similarity tier',
      '严格': 'Strict',
      '标准': 'Standard',
      '宽松': 'Loose',
      'dHash 阈值（0–64）：比较相邻像素的明暗变化，数值为两张图允许不同的位数；越大越容易归为同组。': 'dHash threshold (0–64): compares light/dark changes between neighboring pixels; the value is how many differing bits are allowed between two images. Larger values group more images together.',
      'aHash 阈值（0–64）：比较灰度缩略图各区域相对平均亮度的明暗分布，数值为两张图允许不同的位数；越大越容易归为同组。': 'aHash threshold (0–64): compares how regions of the grayscale thumbnail differ from its average brightness; the value is how many differing bits are allowed between two images. Larger values group more images together.',
      '宽高比容差（0–100%）：两张图宽高比允许相差的最大相对比例；越大越容易归为同组。': 'Aspect tolerance (0–100%): maximum relative difference allowed between the aspect ratios of two images. Larger values group more images together.',
      '相关系数下限（0–1）：标准化灰度缩略图整体明暗布局的 Pearson 相关系数最低要求；越小越容易归为同组。': 'Correlation minimum (0–1): minimum Pearson correlation required between the overall light/dark layout of normalized grayscale thumbnails. Lower values group more images together.',
      'dHash ≤{d} · aHash ≤{a} · 宽高比容差 ≤{aspect} · 相关系数 ≥{corr}': 'dHash ≤{d} · aHash ≤{a} · Aspect tolerance ≤{aspect} · Correlation ≥{corr}',
      '使用上次分组': 'Use last grouping',
      '重新分组': 'Regroup',
      '调整档位参数…': 'Adjust tier settings…',
      '上次分组：{count} 组。直接读取已有结果，不会重新计算。': 'Last grouping: {count} groups. Reads the saved result without recalculating.',
      '当前文件夹还没有已保存的分组结果。': 'There is no saved grouping result for this folder yet.',
      '将对当前文件夹的全部 {count} 张图片按“{tier}”重新计算；已有分组（包括手动调整）会被替换。': 'All {count} images in this folder will be recalculated using “{tier}”; existing groups, including manual edits, will be replaced.',
      '相似图片分组档位': 'Similar-image grouping tiers',
      '严格档最严格，宽松档最宽松；dHash/aHash 阈值越大、宽高比容差越大、相关系数下限越低，越容易分到同组。': 'Strict is the strictest tier and Loose the loosest; larger dHash/aHash thresholds and aspect tolerance, or a lower correlation minimum, group more images together.',
      '数值调整后，下次点击“重新分组”时生效。': 'Changes take effect the next time you click “Regroup”.',
      'dHash 阈值': 'dHash threshold',
      'aHash 阈值': 'aHash threshold',
      '宽高比容差 (%)': 'Aspect tolerance (%)',
      '相关系数下限': 'Correlation minimum',
      '每个档位的 dHash、aHash 阈值必须为 0–64 的整数。': 'Each tier’s dHash and aHash thresholds must be integers from 0 to 64.',
      '每个档位的宽高比容差必须为 0–100 的百分数。': 'Each tier’s aspect tolerance must be a percentage from 0 to 100.',
      '每个档位的相关系数下限必须为 0–1 的数值。': 'Each tier’s correlation minimum must be a number from 0 to 1.',
      '自动选片会直接使用这里的“单次对比的图片数量”，该设置只在全局设置中显示和修改。': 'Auto select always uses this “Images per comparison” value; it is shown and changed only in global Settings.',
      '自动选片': 'Auto select',
      '图片分组': 'Image grouping',
      '图片分组…': 'Image grouping…',
      '打开图片分组对话框，可选择人物分组或相似分组': 'Open image grouping to choose People or Similar images',
      '分组类型': 'Grouping type',
      '人物分组': 'People',
      '相似分组': 'Similar images',
      'ArcFace 人脸识别': 'ArcFace face recognition',
      '人体 ReID 与连续拍摄补全': 'Body ReID & continuous-shot filling',
      'ArcFace 人脸匹配阈值': 'ArcFace match threshold',
      'ArcFace 人脸检测最低置信度': 'ArcFace detection score',
      '最小人脸尺寸（像素）': 'Minimum face size (px)',
      '人体 ReID 匹配阈值': 'Body ReID match threshold',
      '人体检测最低置信度': 'Body detection score',
      '连续拍摄最大间隔（张）': 'Max continuous-shot gap (photos)',
      '连续补全人体外观阈值': 'Continuity appearance threshold',
      '启用人体 ReID 辅助背影': 'Enable body ReID for back views',
      '启用连续拍摄补全': 'Enable continuous-shot filling',
      'ArcFace 人脸匹配阈值（0–1）：同一人物两张脸的余弦相似度最低要求；越高越严格，越不容易把相似的人误合并。': 'ArcFace match threshold (0–1): minimum cosine similarity between two faces of the same person. Higher is stricter and reduces false merges.',
      'ArcFace 人脸检测最低置信度（0–1）：低于该值的脸会被忽略；越高只保留更可靠、更清晰的正脸。': 'ArcFace detection score (0–1): faces below this confidence are ignored. Higher keeps only more reliable, clearer frontal faces.',
      '最小人脸尺寸（像素）：人脸框短边小于该值时不参与识别；合影中的小脸可适当调低。': 'Minimum face size (pixels): face boxes with a shorter side below this are ignored. Lower it for small faces in group photos.',
      '人体 ReID 匹配阈值（0–1）：根据衣着、体态等人体外观把无脸/背影关联到人物的余弦相似度最低要求；越高越严格。': 'Body ReID match threshold (0–1): minimum cosine similarity for linking a faceless or back-view body to a person by clothing and body appearance. Higher is stricter.',
      '人体检测最低置信度（0–1）：低于该值的人体框不会用于 ReID 匹配；越高越保守。': 'Body detection score (0–1): person boxes below this confidence are not used for ReID. Higher is more conservative.',
      '连续拍摄最大间隔（张）：同一人物前后两个 ArcFace 人脸锚点之间，最多尝试补全多少张中间照片；超过则不做连续推断。': 'Max continuous-shot gap (photos): maximum number of intermediate photos to fill between two ArcFace anchors of the same person. Larger gaps are not inferred.',
      '连续补全人体外观阈值（0–1）：在前后人脸锚点之间推断中间背影时使用的较低人体相似度下限；越低越积极，也更容易误关联。': 'Continuity appearance threshold (0–1): lower body-similarity floor used to fill intermediate back views between face anchors. Lower is more aggressive and more error-prone.',
      '人物分组只在本机运行 ArcFace；人脸较小时可降低最小尺寸，误合并较多时可提高人脸匹配阈值。': 'People grouping runs ArcFace locally. Lower the minimum size for small faces; raise the ArcFace match threshold if different people are merged.',
      '根据衣着与体态等人体外观，把无脸或背影照片关联到 ArcFace 已建立的人物。没有正脸锚点的背影会归入临时的背影人物组。': 'Links faceless or back-view photos to ArcFace identities using body appearance such as clothing and shape. Back views with no facial anchor become provisional body-only groups.',
      '同一人物在前后照片都通过 ArcFace 确认、且中间没有其他人脸冲突时，可用较低的外观阈值补全中间背影，并标记为“连续拍摄推断”。': 'When the same person is confirmed by ArcFace before and after a gap without conflicting faces, a lower appearance threshold can fill intermediate back views, marked as continuous-shot inference.',
      'ArcFace 与人体 ReID 的相似度阈值、置信度和连续补全外观阈值必须为 0–1 的数值。': 'ArcFace and body ReID similarity, confidence, and continuity appearance values must be numbers from 0 to 1.',
      '最小人脸尺寸必须为 8–1024 的整数。': 'Minimum face size must be an integer from 8 to 1024.',
      '连续拍摄最大间隔必须为 1–100 的整数。': 'Maximum continuous-shot gap must be an integer from 1 to 100.',
      '正在准备人物分组…': 'Preparing people grouping…',
      '正在分析人物': 'Analyzing people',
      '取消人物分组': 'Cancel people grouping',
      '所有识别都在本机运行，照片不会上传。': 'All recognition runs locally; photos are never uploaded.',
      'ArcFace 用于人脸身份，人体 ReID 用于背影辅助；完成后会显示人物卡片。': 'ArcFace identifies faces and body ReID assists with back views. Person cards appear when finished.',
      '开始人物分组': 'Start people grouping',
      '人物分组环境未就绪': 'People grouping runtime is not ready',
      '当前参数：ArcFace ≥{face}，人脸检测 ≥{det}，最小人脸 {size}px，人体 ReID ≥{body}，连续补全最多 {gap} 张': 'Current parameters: ArcFace ≥{face}, face detection ≥{det}, minimum face {size}px, body ReID ≥{body}, continuity up to {gap} photos',
      '当前参数：ArcFace ≥{face}，人脸检测 ≥{det}，最小人脸 {size}px；人体 ReID 背影辅助已关闭': 'Current parameters: ArcFace ≥{face}, face detection ≥{det}, minimum face {size}px; body ReID assistance is off',
      '在本机用 ArcFace 识别人脸，并用人体 ReID 辅助识别背影和无脸照片；所有推理均在本地进行，不上传照片。': 'Recognize faces locally with ArcFace and use body ReID to assist with back views and faceless photos. All inference is local; no photo is uploaded.',
      '正在检查人物分组环境…': 'Checking the people grouping runtime…',
      '人物分组环境未就绪。': 'The people grouping runtime is not ready.',
      '缺少：': 'Missing:',
      '模型目录：': 'Model directory:',
      '本地 ArcFace 与人体 ReID 已就绪。': 'Local ArcFace and body ReID are ready.',
      '调整识别参数…': 'Adjust recognition settings…',
      '同一人物可以在多张照片中重复出现；合影会同时归入出现的各个人物。点击人物卡片可选中该人物的全部照片。': 'The same person can appear in many photos, and group photos belong to every person in them. Click a person card to select all photos of that person.',
      '发现 {people} 位人物，涉及 {photos} 张照片。': 'Found {people} people across {photos} photos.',
      '其中 {count} 组只有背影/无正脸。': '{count} are provisional back-view/no-face groups.',
      '连续拍摄推断补全 {count} 张。': 'Continuous-shot inference filled {count} photos.',
      '选中该人物的 {count} 张照片': 'Select the {count} photos of this person',
      '{count} 张照片': '{count} photos',
      '仅背影/无正脸': 'Back view only / no face',
      '含连续拍摄推断': 'Includes continuous-shot inference',
      '当前没有识别到可分组的人物。': 'No groupable people were recognized in this folder.',
      '尚未进行人物分组。点击下方“开始人物分组”。': 'People grouping has not been run yet. Click “Start people grouping” below.',
      '有 {count} 张图片分析失败，已跳过。': '{count} photos could not be analyzed and were skipped.',
      '没有可选中的人物照片。': 'No photos are available to select for this person.',
      '已选中该人物的 {count} 张照片。': 'Selected the {count} photos of this person.',
      '已取消人物分组。': 'People grouping cancelled.',
      '人物分组失败': 'People grouping failed',
      '人物分组已结束，但当前文件夹已改变。': 'People grouping finished, but the current folder has changed.',
      '人物分组完成：发现 {count} 位人物。': 'People grouping finished: {count} people found.',
      '使用 DeepSeek Flash 自动对比并选出最佳图片': 'Use DeepSeek Flash to compare images and automatically pick the best ones',
      '单次对比的图片数量': 'Images per comparison',
      '需要选中的图片数量（默认为选中组数）': 'Images to select (defaults to selected group count)',
      '单次对比的图片数量必须为 1–600 的整数。': 'Images per comparison must be an integer from 1 to 600.',
      '需要选中的图片数量（默认为选中组数）必须为正整数。': 'Images to select (defaults to selected group count) must be a positive integer.',
      '需要选中的图片数量（默认为选中组数）不能超过候选图片数量（{total} 张）。': 'Images to select (defaults to selected group count) cannot exceed the {total} candidate images.',
      '已选择图片：本次仅使用选中的 {input} 张图片参与自动选片（同名筛选后候选 {count} 张）。': 'Images are selected: only the {input} selected images will be used for AI selection ({count} candidates after same-name filtering).',
      '未选择图片：本次使用当前文件夹的全部图片参与自动选片（同名筛选后候选 {count} 张）。': 'No images are selected: all images in the current folder will be used for AI selection ({count} candidates after same-name filtering).',
      '没有可提交给 AI 的图片。': 'There are no images to submit to AI.',
      '使用分组筛选以提升精准度': 'Use grouping to improve accuracy',
      '排除同名图片以降低开销': 'Exclude same-name images to reduce cost',
      '使用低清图片以降低开销': 'Use low-detail images to reduce cost',
      '开始自动选图': 'Start auto selection',
      '加载上次选图结果': 'Load last selection result',
      '加载保存在输出文件中的上次自动选图结果': 'Load the last automatic selection result saved in the output file',
      '没有可加载的上次选图结果。': 'There is no previous selection result to load.',
      '已加载上次选图结果（{count} 张）。': 'Loaded the last selection result ({count} images).',
      '使用 DeepSeek Flash 对图片进行比较，并根据模型评分自动勾选最佳图片。': 'Compare images with DeepSeek Flash and automatically select the best-rated images.',
      '已有分组时按分组边界逐组提交，不会跨组凑满数量；单组超过上限时在本组内分批。': 'With groups, each group is submitted separately and never mixed to fill capacity; a group larger than the limit is split within that group.',
      '候选 {count} 张 · 共 {batches} 批。': '{count} candidates · {batches} batches.',
      '包含同名图片': 'Include same-name images',
      '关闭时，同名但不同后缀（例如 ARW 与 JPG）只保留一张，优先 JPG/PNG；开启后全部计入。': 'When off, files sharing a stem (e.g. ARW and JPG) keep one representative, preferring JPG/PNG; when on, all are included.',
      '使用高清图片': 'Use high-detail images',
      '高清约 1000 tokens/张，低清约 200 tokens/张。': 'High detail is about 1,000 tokens/image; low detail is about 200 tokens/image.',
      '开销预测': 'Cost estimate',
      '预计 Tokens': 'Estimated tokens',
      '{tokens} tokens': '{tokens} tokens',
      '预计费用': 'Estimated cost',
      '¥{cny} / ${usd}': '¥{cny} / ${usd}',
      '{count} 张 × {perImage} tokens/张 · 当前为{period}费率': '{count} images × {perImage} tokens/image · current {period} rate',
      '高峰': 'peak',
      '空闲': 'off-peak',
      '高峰时段为北京时间工作日 9:00–12:00、14:00–18:00；其余时间为空闲时段。': 'Peak hours are weekdays 9:00–12:00 and 14:00–18:00 Beijing time; all other times are off-peak.',
      '正在自动选片': 'Auto-selecting images',
      '正在准备自动选片…': 'Preparing automatic selection…',
      '取消选片': 'Cancel selection',
      '正在使用 DeepSeek Flash 对比图片。关闭此窗口后会继续在后台运行，也可以在任务栏取消。': 'Comparing images with DeepSeek Flash. You can close this window to let it run in the background and cancel it from the task bar.',
      '每批返回后会更新对比进度；完成后自动选中模型评分最高的图片。': 'Progress updates as each batch returns; when finished, the highest-rated images are selected automatically.',
      '正在自动选片（{count} 张）': 'Auto-selecting ({count} images)',
      '自动选片失败': 'AI selection failed',
      '自动选片完成': 'Auto selection complete',
      '已自动选中 {count} 张图片（共提交 {total} 张，请求选中 {requested} 张）。': 'Selected {count} images from {total} submitted ({requested} requested).',
      '选中的图片': 'Selected images',
      '实际选中的数量少于请求数量，请检查失败信息。': 'Fewer images were selected than requested; please check the failure details.',
      '实际用量：输入 {input} tokens · 输出 {output} tokens': 'Actual usage: {input} input tokens · {output} output tokens',
      '部分图片读取失败：': 'Some images could not be read:',
      '部分批次对比失败：': 'Some comparison batches failed:',
      '第 {index} 批：{error}': 'Batch {index}: {error}',
      '已取消自动选片。': 'AI selection cancelled.',
      '自动选片已结束，但当前文件夹已改变。': 'AI selection finished, but the current folder has changed.',
    }
    const ZH = Object.fromEntries(Object.keys(EN).map((key) => [key, key]))
    let clientCtx = null
    let currentTranslator = null

    function tr(key, params) {
      let text = key
      if (currentTranslator) {
        try { text = currentTranslator(key, params) } catch { text = key }
      } else if (EN[key]) {
        text = EN[key]
      }
      if (!params) return text
      return String(text).replace(/\{(\w+)\}/g, (match, name) => (name in params ? String(params[name]) : match))
    }

    function validGroupingTier(value) {
      if (GROUPING_TIER_IDS.includes(value)) return value
      return LEGACY_GROUPING_TIER_IDS[value] || 'standard'
    }

    function normalizeGroupingTier(value, fallback = DEFAULT_GROUPING_TIERS.standard) {
      const source = value && typeof value === 'object' ? value : {}
      const integer = (candidate, low, high, previous) => (
        Number.isInteger(candidate) && candidate >= low && candidate <= high ? candidate : previous
      )
      const number = (candidate, low, high, previous) => (
        typeof candidate === 'number' && Number.isFinite(candidate) && candidate >= low && candidate <= high ? candidate : previous
      )
      return {
        dThreshold: integer(source.dThreshold, 0, 64, fallback.dThreshold),
        aThreshold: integer(source.aThreshold, 0, 64, fallback.aThreshold),
        aspectTolerance: number(source.aspectTolerance, 0, 1, fallback.aspectTolerance),
        correlationThreshold: number(source.correlationThreshold, 0, 1, fallback.correlationThreshold),
      }
    }

    function normalizeGroupingTiers(value) {
      const source = value && typeof value === 'object' ? value : {}
      return Object.fromEntries(GROUPING_TIER_IDS.map((id) => {
        const candidate = source[id] !== undefined ? source[id] : source[LEGACY_GROUPING_TIER_SOURCE[id]]
        return [id, normalizeGroupingTier(candidate, DEFAULT_GROUPING_TIERS[id])]
      }))
    }

    function groupingAspectText(value) {
      return String(Number((value * 100).toFixed(4)))
    }

    function formatTierNumber(value) {
      return String(Number(Number(value).toFixed(4)))
    }

    function normalizeFaceGrouping(value) {
      const source = value && typeof value === 'object' ? value : {}
      const integer = (key, low, high) => (
        Number.isInteger(source[key]) && source[key] >= low && source[key] <= high ? source[key] : DEFAULT_FACE_GROUPING[key]
      )
      const number = (key, low, high) => (
        typeof source[key] === 'number' && Number.isFinite(source[key]) && source[key] >= low && source[key] <= high ? source[key] : DEFAULT_FACE_GROUPING[key]
      )
      const boolean = (key) => typeof source[key] === 'boolean' ? source[key] : DEFAULT_FACE_GROUPING[key]
      return {
        faceThreshold: number('faceThreshold', 0, 1),
        faceDetScore: number('faceDetScore', 0, 1),
        minFaceSize: integer('minFaceSize', 8, 1024),
        bodyEnabled: boolean('bodyEnabled'),
        bodyReidThreshold: number('bodyReidThreshold', 0, 1),
        bodyDetScore: number('bodyDetScore', 0, 1),
        continuityEnabled: boolean('continuityEnabled'),
        continuityMaxGap: integer('continuityMaxGap', 1, 100),
        continuityThreshold: number('continuityThreshold', 0, 1),
      }
    }

    function normalizeImageSort(value) {
      return IMAGE_SORT_OPTIONS.some((option) => option.id === value) ? value : 'name'
    }

    function normalizeImageFormats(value) {
      const source = value && typeof value === 'object' ? value : {}
      const normalized = {}
      for (const option of IMAGE_FORMAT_OPTIONS) normalized[option.id] = source[option.id] !== false
      return Object.values(normalized).some(Boolean) ? normalized : { ...DEFAULT_IMAGE_FORMATS }
    }

    function imageListingOptions(prefs) {
      const formats = normalizeImageFormats(prefs && prefs.imageFormats)
      return {
        sort: normalizeImageSort(prefs && prefs.imageSort),
        formats: IMAGE_FORMAT_OPTIONS.map((option) => option.id).filter((id) => formats[id]),
      }
    }

    function readPrefs() {
      try {
        const raw = window.localStorage.getItem(PREFS_KEY)
        const parsed = raw ? JSON.parse(raw) : null
        if (parsed && typeof parsed === 'object') {
          const fromCurrentPrefs = Number(parsed.prefsVersion) >= 4
          const merged = {
            ...DEFAULT_PREFS, ...parsed,
            groupingTier: validGroupingTier(parsed.groupingTier),
            groupingTiers: normalizeGroupingTiers(fromCurrentPrefs ? parsed.groupingTiers : undefined),
            faceGrouping: normalizeFaceGrouping(parsed.faceGrouping),
            imageSort: normalizeImageSort(parsed.imageSort),
            imageFormats: normalizeImageFormats(parsed.imageFormats),
            aiBatchSize: Number.isInteger(parsed.aiBatchSize) && parsed.aiBatchSize >= 1 && parsed.aiBatchSize <= 600
              ? parsed.aiBatchSize : DEFAULT_PREFS.aiBatchSize,
          }
          // 旧版默认值 768；无版本号的旧偏好升级到 README 约定的 1280 默认预览最长边。
          if (!parsed.prefsVersion) {
            if (Number(parsed.previewEdge) === 768) merged.previewEdge = 1280
          }
          merged.prefsVersion = 6
          return merged
        }
      } catch { /* ignore corrupted local preferences */ }
      return { ...DEFAULT_PREFS, imageFormats: { ...DEFAULT_IMAGE_FORMATS } }
    }

    function writePrefs(prefs) {
      try { window.localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)) } catch { /* storage may be disabled */ }
    }

    function apiUrl(sub, params = {}) {
      const search = new URLSearchParams()
      for (const [key, value] of Object.entries(params)) {
        if (value === undefined || value === null || value === '') continue
        search.set(key, String(value))
      }
      const qs = search.toString()
      return API_PREFIX + sub + (qs ? '?' + qs : '')
    }

    async function api(sub, { method = 'GET', body, signal } = {}) {
      const options = { method, signal, headers: {} }
      if (body !== undefined) {
        options.method = 'POST'
        options.headers['content-type'] = 'application/json'
        options.headers['x-photo-view-and-selector'] = '1'
        options.body = JSON.stringify(body)
      }
      const response = await fetch(API_PREFIX + sub, options)
      let data = null
      try { data = await response.json() } catch { data = null }
      if (!response.ok || !data || data.ok === false) {
        const message = (data && data.error) || ('HTTP ' + response.status)
        const error = new Error(message)
        error.status = response.status
        if (data && data.code) error.code = data.code
        throw error
      }
      return data
    }

    function clamp(value, low, high) {
      return Math.max(low, Math.min(high, value))
    }

    function baseName(folder) {
      const parts = String(folder || '').replace(/[\\/]+$/, '').split(/[\\/]/)
      return parts[parts.length - 1] || folder || ''
    }

    function trimPathEnd(value) {
      const text = String(value || '').trim()
      if (text === '/' || /^[A-Za-z]:[\\/]$/.test(text)) return text
      return text.replace(/[\\/]+$/, '')
    }

    function samePathText(left, right) {
      const a = trimPathEnd(left)
      const b = trimPathEnd(right)
      if (a === '' || b === '') return false
      const windowsStyle = /^[A-Za-z]:/.test(a) || /^[A-Za-z]:/.test(b) || a.includes('\\') || b.includes('\\')
      return windowsStyle ? a.toLowerCase() === b.toLowerCase() : a === b
    }

    function parentPath(folder) {
      const text = trimPathEnd(folder)
      const index = Math.max(text.lastIndexOf('\\'), text.lastIndexOf('/'))
      if (index < 0) return ''
      if (index === 0) return text[0]
      let parent = text.slice(0, index)
      if (/^[A-Za-z]:$/.test(parent)) parent += text[index]
      return parent
    }

    function fileStem(name) {
      return String(name || '').replace(/\.[^.]+$/, '')
    }

    function nowStamp() {
      const d = new Date()
      const p = (n, w = 2) => String(n).padStart(w, '0')
      return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`
    }

    const AI_DEFAULT_BATCH_SIZE = 50
    const AI_DEFAULT_UNGROUPED_PICK_COUNT = 10
    const AI_MAX_BATCH_SIZE = 600
    const AI_TOKENS_PER_IMAGE = { hd: 1000, low: 200 }
    // 单位：百万分之一货币单位，避免浮点相乘误差。费率由选片助手的开销预测口径给定。
    const AI_COST_MICRO_PER_IMAGE = {
      hd: { peak: { cny: 15000, usd: 2000 }, offpeak: { cny: 7000, usd: 1000 } },
      low: { peak: { cny: 4000, usd: 600 }, offpeak: { cny: 2000, usd: 300 } },
    }

    function aiSelectionPeriod(now = new Date()) {
      // 北京时间无夏令时；空闲时段为工作日 9–12、14–18 以外以及周末。
      const beijing = new Date(now.getTime() + 8 * 3600 * 1000)
      const day = beijing.getUTCDay()
      const minutes = beijing.getUTCHours() * 60 + beijing.getUTCMinutes()
      const weekday = day >= 1 && day <= 5
      const workHours = (minutes >= 9 * 60 && minutes < 12 * 60) || (minutes >= 14 * 60 && minutes < 18 * 60)
      return weekday && workHours ? 'peak' : 'offpeak'
    }

    function aiSelectionCost(useHdImages, count, now = new Date()) {
      const quality = useHdImages === true ? 'hd' : 'low'
      const period = aiSelectionPeriod(now)
      const tokenPerImage = AI_TOKENS_PER_IMAGE[quality]
      const rate = AI_COST_MICRO_PER_IMAGE[quality][period]
      const images = Math.max(0, Math.trunc(Number(count) || 0))
      return {
        quality, period, tokenPerImage, images,
        tokens: images * tokenPerImage,
        cnyMicro: images * rate.cny,
        usdMicro: images * rate.usd,
      }
    }

    function formatAiNumber(value) {
      const number = Number(value) || 0
      return String(Math.round(number)).replace(/\B(?=(\d{3})+(?!\d))/g, ',')
    }

    function formatAiMoney(micro) {
      const amount = (Number(micro) || 0) / 1000000
      return amount.toLocaleString('en-US', { maximumFractionDigits: 4 })
    }

    function aiImagePreference(name) {
      const ext = (String(name).match(/\.[^.]+$/) || [''])[0].toLowerCase()
      return ext === '.jpg' || ext === '.jpeg' || ext === '.png' ? 0 : 1
    }

    // 与宿主 prepareAiSelection 保持同一套规划：分组是边界，不是可随意补满的容量槽。
    function aiSelectionPlan(images, groups, options = {}) {
      const imageNames = (Array.isArray(images) ? images : []).map((item) => (
        typeof item === 'string' ? item : String(item?.name || '')
      )).filter(Boolean)
      const names = [...new Set(imageNames)]
      const selectedNames = new Set((Array.isArray(options.selectedNames) ? options.selectedNames : []).map(String).filter(Boolean))
      const selectedOnly = selectedNames.size > 0
      const scopedNames = selectedOnly ? names.filter((name) => selectedNames.has(name)) : names
      const requestedBatchSize = Math.trunc(Number(options.batchSize) || AI_DEFAULT_BATCH_SIZE)
      const batchSize = Math.max(1, Math.min(AI_MAX_BATCH_SIZE, requestedBatchSize))
      const includeSameName = options.includeSameName === true
      const allowed = new Set(scopedNames)
      if (!includeSameName) {
        const keep = new Map()
        for (const name of scopedNames) {
          const stem = fileStem(name).toLowerCase()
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
        const members = Array.isArray(rawGroup) ? rawGroup : []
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
        for (const members of cleanGroups) {
          for (let offset = 0; offset < members.length; offset += batchSize) {
            batches.push(members.slice(offset, offset + batchSize))
          }
        }
        for (let offset = 0; offset < ungrouped.length; offset += batchSize) {
          batches.push(ungrouped.slice(offset, offset + batchSize))
        }
      } else {
        for (let offset = 0; offset < kept.length; offset += batchSize) {
          batches.push(kept.slice(offset, offset + batchSize))
        }
      }
      const groupsCount = cleanGroups.length
      const defaultPickCount = groupsCount > 0
        ? Math.min(groupsCount, kept.length)
        : Math.min(AI_DEFAULT_UNGROUPED_PICK_COUNT, kept.length)
      return {
        names: kept, groups: cleanGroups, batches, total: kept.length, groupsCount,
        grouped: groupsCount > 0, defaultPickCount, selectedOnly, inputCount: scopedNames.length,
      }
    }

    function zoomColumns(index) {
      const z = ZOOM_LEVELS[clamp(index, 0, ZOOM_LEVELS.length - 1)]
      if (z >= 0.55) return 1
      if (z >= 0.30 && z < 0.40) return 3
      if (z >= 0.40 && z < 0.55) return 2
      return Math.max(1, Math.round(MIN_COLUMNS / (z / 0.10)))
    }

    function tileMetrics(index, viewportW, count, placeholder = 0, singleOffset = null) {
      const cols = zoomColumns(index)
      const z = ZOOM_LEVELS[clamp(index, 0, ZOOM_LEVELS.length - 1)]
      const width = Math.max(1, Math.round(viewportW || 0))
      const tile = cols === 1 ? Math.max(1, Math.floor(width * z)) : Math.max(1, Math.floor(width / cols))
      const requestedOffset = singleOffset === null || singleOffset === undefined
        ? Math.floor((width - tile) / 2)
        : Math.round(singleOffset)
      const offsetX = cols === 1 ? clamp(requestedOffset, 0, Math.max(0, width - tile)) : 0
      const contentWidth = cols === 1 ? Math.max(width, tile) : cols * tile
      const rows = Math.ceil((count + placeholder) / cols)
      return { cols, tile, offsetX, contentWidth, rows, contentHeight: rows * tile, z }
    }

    // 普通滚轮步长：视图区高度大于单格图片高度时按“一行”翻动，否则固定 45px/档。
    function wheelScrollDelta(viewportHeight, imageHeight, deltaY, deltaMode = 0) {
      const absolute = Math.abs(deltaY)
      if (absolute === 0) return 0
      const oneRow = viewportHeight > imageHeight
      const direction = deltaY > 0 ? 1 : -1
      const largeStep = oneRow ? imageHeight : WHEEL_FIXED_STEP
      if (deltaMode === 0 && absolute < 50) {
        // 触控板/高精度滚轮的细粒度增量按比例平滑滚动，避免每个微小事件都跳过一整行。
        return deltaY * largeStep / 100
      }
      const notches = deltaMode === 1
        ? Math.max(1, Math.round(absolute / 3))
        : deltaMode === 2
          ? 1
          : Math.max(1, Math.round(absolute / 100))
      return direction * notches * largeStep
    }

    const GROUP_HEADER_HEIGHT = 34
    const GROUP_GAP = 12

    // 无分组时等同于原来的扁平网格；有分组时每组前加一条组头，后续图片从下一行开始。
    // 用于多列缩放锚定的 placeholder 只作用于鼠标下的图片所在组（分组视图）或整张扁平网格。
    function buildGridLayout(index, viewportW, images, groups, placeholder = 0, singleOffset = null, placeholderSection = 0) {
      const count = images.length
      const base = tileMetrics(index, viewportW, count, 0, singleOffset)
      const grouped = Array.isArray(groups) && groups.length > 0 && count > 0
      const byName = new Map()
      for (let i = 0; i < count; i += 1) byName.set(images[i].name, i)
      const normalized = []
      if (grouped) {
        const seen = new Set()
        let groupIndex = 0
        for (const group of groups) {
          if (!Array.isArray(group)) continue
          const indexes = []
          for (const name of group) {
            const imageIndex = byName.get(name)
            if (imageIndex === undefined || seen.has(imageIndex)) continue
            seen.add(imageIndex)
            indexes.push(imageIndex)
          }
          if (indexes.length > 0) {
            normalized.push({ indexes, ungrouped: false, groupIndex })
            groupIndex += 1
          }
        }
        const ungrouped = []
        for (let i = 0; i < count; i += 1) if (!seen.has(i)) ungrouped.push(i)
        if (ungrouped.length > 0) normalized.push({ indexes: ungrouped, ungrouped: true, groupIndex: null })
      } else if (count > 0) {
        normalized.push({ indexes: images.map((_, i) => i), ungrouped: false, groupIndex: null })
      }
      const sections = []
      const positions = new Array(count).fill(null)
      let cursor = 0
      normalized.forEach((entry, sectionIndex) => {
        const indexes = entry.indexes
        const activePlaceholder = grouped
          ? (sectionIndex === placeholderSection ? placeholder : 0)
          : placeholder
        const headerTop = grouped ? cursor : null
        if (grouped) cursor += GROUP_HEADER_HEIGHT
        const tileTop = cursor
        const rows = indexes.length > 0 ? Math.ceil((activePlaceholder + indexes.length) / base.cols) : 0
        const section = {
          indexes, headerTop, tileTop, rows, height: (grouped ? GROUP_HEADER_HEIGHT : 0) + rows * base.tile,
          ungrouped: entry.ungrouped === true, groupIndex: entry.groupIndex,
        }
        sections.push(section)
        for (let localIndex = 0; localIndex < indexes.length; localIndex += 1) {
          const slot = activePlaceholder + localIndex
          const row = Math.floor(slot / base.cols)
          const col = slot % base.cols
          positions[indexes[localIndex]] = {
            sectionIndex, localIndex, row, col, slot,
            top: tileTop + row * base.tile, left: base.offsetX + col * base.tile,
          }
        }
        cursor = tileTop + rows * base.tile
        if (grouped) cursor += GROUP_GAP
      })
      return {
        cols: base.cols, tile: base.tile, offsetX: base.offsetX, contentWidth: base.contentWidth, z: base.z,
        contentHeight: Math.max(0, cursor - (grouped && normalized.length > 0 ? GROUP_GAP : 0)),
        sections, positions, grouped, placeholder, placeholderSection,
      }
    }

    function layoutHitTest(layout, contentX, contentY) {
      const col = Math.floor((contentX - layout.offsetX) / layout.tile)
      if (col < 0 || col >= layout.cols) return null
      for (let sectionIndex = 0; sectionIndex < layout.sections.length; sectionIndex += 1) {
        const section = layout.sections[sectionIndex]
        if (!section.rows) continue
        const activePlaceholder = layout.grouped
          ? (sectionIndex === layout.placeholderSection ? layout.placeholder : 0)
          : layout.placeholder
        const relativeY = contentY - section.tileTop
        if (relativeY < 0 || relativeY >= section.rows * layout.tile) continue
        const row = Math.floor(relativeY / layout.tile)
        const localIndex = row * layout.cols + col - activePlaceholder
        if (localIndex < 0 || localIndex >= section.indexes.length) return null
        return { index: section.indexes[localIndex], sectionIndex, section, row, col, localIndex }
      }
      return null
    }

    function collectVisibleTiles(layout, scrollTop, viewportH, overscan) {
      const result = []
      const top = scrollTop - overscan
      const bottom = scrollTop + viewportH + overscan
      for (let sectionIndex = 0; sectionIndex < layout.sections.length; sectionIndex += 1) {
        const section = layout.sections[sectionIndex]
        if (!section.rows) continue
        const activePlaceholder = layout.grouped
          ? (sectionIndex === layout.placeholderSection ? layout.placeholder : 0)
          : layout.placeholder
        const sectionTop = section.tileTop
        const sectionBottom = sectionTop + section.rows * layout.tile
        if (sectionBottom <= top || sectionTop >= bottom) continue
        const rowStart = Math.max(0, Math.floor((top - sectionTop) / layout.tile))
        const rowEnd = Math.min(section.rows, Math.ceil((bottom - sectionTop) / layout.tile))
        for (let row = rowStart; row < rowEnd; row += 1) {
          for (let col = 0; col < layout.cols; col += 1) {
            const localIndex = row * layout.cols + col - activePlaceholder
            if (localIndex < 0 || localIndex >= section.indexes.length) continue
            result.push({
              index: section.indexes[localIndex], sectionIndex, row, col,
              left: layout.offsetX + col * layout.tile, top: sectionTop + row * layout.tile,
            })
          }
        }
      }
      return result
    }

    function collectVisibleHeaders(layout, scrollTop, viewportH, overscan) {
      const result = []
      if (!layout.grouped) return result
      const top = scrollTop - overscan
      const bottom = scrollTop + viewportH + overscan
      for (let sectionIndex = 0; sectionIndex < layout.sections.length; sectionIndex += 1) {
        const section = layout.sections[sectionIndex]
        if (section.headerTop === null) continue
        if (section.headerTop + GROUP_HEADER_HEIGHT <= top || section.headerTop >= bottom) continue
        result.push({ section, sectionIndex, top: section.headerTop })
      }
      return result
    }

    function layoutImageRows(layout) {
      const rows = []
      for (let sectionIndex = 0; sectionIndex < layout.sections.length; sectionIndex += 1) {
        const section = layout.sections[sectionIndex]
        if (!section.rows) continue
        const activePlaceholder = layout.grouped
          ? (sectionIndex === layout.placeholderSection ? layout.placeholder : 0)
          : layout.placeholder
        for (let row = 0; row < section.rows; row += 1) {
          const firstLocal = row * layout.cols - activePlaceholder
          const lastLocal = Math.min(section.indexes.length, firstLocal + layout.cols)
          if (lastLocal <= Math.max(0, firstLocal)) continue
          rows.push({ top: section.tileTop + row * layout.tile, sectionIndex, row })
        }
      }
      return rows
    }

    // 分组视图的滚轮按“当前第一条完整可见的行”对齐：让下一行/上一行移动到它原来的屏幕位置。
    // 一个普通滚轮事件固定只走一行，不因设备的 deltaY 较大而一次跳多行。
    function groupedWheelScrollTop(layout, scrollTop, viewportH, deltaY) {
      if (!layout.grouped || layout.sections.length === 0) return null
      const absolute = Math.abs(deltaY)
      if (absolute === 0) return null
      const rows = layoutImageRows(layout)
      if (rows.length === 0) return null
      const direction = deltaY > 0 ? 1 : -1
      let next = scrollTop
      let current = -1
      for (let i = 0; i < rows.length; i += 1) {
        const top = rows[i].top
        if (top >= next - 0.5 && top + layout.tile <= next + viewportH + 0.5) {
          current = i
          break
        }
      }
      if (current < 0) return null
      if (direction > 0) {
        if (current + 1 >= rows.length) return null
        return Math.max(next + rows[current + 1].top - rows[current].top, rows[current].top + 1)
      }
      if (current === 0) return null
      return next + rows[current - 1].top - rows[current].top
    }

    function normalizeGroupsForImages(groups, images) {
      const names = new Set(images.map((item) => item.name))
      const seen = new Set()
      const normalized = []
      for (const rawGroup of (Array.isArray(groups) ? groups : [])) {
        const values = Array.isArray(rawGroup) ? rawGroup : (Array.isArray(rawGroup?.images) ? rawGroup.images : [])
        const members = []
        for (const value of values) {
          if (typeof value !== 'string' || !names.has(value) || seen.has(value)) continue
          seen.add(value)
          members.push(value)
        }
        if (members.length > 0) normalized.push(members)
      }
      return normalized
    }

    function orderImagesForGroups(images, groups) {
      const normalized = normalizeGroupsForImages(groups, images)
      const byName = new Map(images.map((item) => [item.name, item]))
      const groupedNames = new Set(normalized.flat())
      const ordered = normalized.flatMap((members) => members.map((name) => byName.get(name))).filter(Boolean)
      for (const item of images) {
        if (!groupedNames.has(item.name)) ordered.push(item)
      }
      return { groups: normalized, images: ordered }
    }

    function parseStrictInt(value) {
      const text = String(value ?? '').trim()
      if (!/^\d+$/.test(text)) return NaN
      return Number(text)
    }

    function parseLooseInt(value, fallback) {
      const n = Number.parseInt(String(value ?? '').trim(), 10)
      return Number.isFinite(n) ? n : fallback
    }

    function formatPercent(value) {
      return Math.round(value * 100) + '%'
    }

    const ICONS = {
      plus: ['M12 5v14M5 12h14'],
      minus: ['M5 12h14'],
      check: ['M5 12.5l4.2 4.2L19 7'],
      close: ['M6 6l12 12M18 6 6 18'],
      search: ['M10.5 17a6.5 6.5 0 1 1 0-13 6.5 6.5 0 0 1 0 13Z', 'm15.5 15.5 5 5'],
      folder: ['M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z'],
      settings: ['M12 15.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Z', 'M19.4 13.5a7.5 7.5 0 0 0 0-3l1.7-1.3-2-3.4-2 .8a7.5 7.5 0 0 0-2.6-1.5L14.2 3h-4.4l-.3 2.1A7.5 7.5 0 0 0 7 6.6l-2-.8-2 3.4 1.7 1.3a7.5 7.5 0 0 0 0 3l-1.7 1.3 2 3.4 2-.8a7.5 7.5 0 0 0 2.6 1.5l.3 2.1h4.4l.3-2.1a7.5 7.5 0 0 0 2.6-1.5l2 .8 2-3.4Z'],
      copy: ['M9 9h11v12H9z', 'M5 15H3V3h11v2'],
      move: ['M3 7h7l2-2h5a2 2 0 0 1 2 2v3H3z', 'M3 10h18v8a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z', 'M12 11v5m-2-2 2 2 2-2'],
      trash: ['M4 7h16', 'M9 7V4h6v3', 'M6 7l1 13h10l1-13', 'M10 11v5m4-5v5'],
      stitch: ['M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z'],
      group: ['M3 6h7v5H3zM14 6h7v5h-7zM3 14h7v5H3zM14 14h7v5h-7z', 'M10 8.5h4M10 16.5h4'],
      export: ['M4 5h16v14H4z', 'M4 15l5-4 4 3 3-2 4 3', 'M9 9.5h.01'],
      refresh: ['M20 11a8 8 0 1 0-2.3 5.7', 'M20 4v7h-7'],
      warning: ['M12 3 2.5 20h19z', 'M12 9v5', 'M12 17.2h.01'],
      info: ['M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Z', 'M12 11v6', 'M12 7.2h.01'],
      sparkles: ['M11 3.5l1.8 4.7 4.7 1.8-4.7 1.8L11 16.5l-1.8-4.7L4.5 10l4.7-1.8Z', 'M19 14l.9 2.1L22 17l-2.1.9L19 20l-.9-2.1L16 17l2.1-.9Z'],
      arrowLeft: ['M15 5l-7 7 7 7'],
      arrowRight: ['M9 5l7 7-7 7'],
    }

    function icon(name, size = 16) {
      const paths = ICONS[name] || ICONS.info
      return h('svg', {
        width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
        strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': 'true',
      }, ...paths.map((d, i) => h('path', { key: i, d })))
    }

    function BrandMark({ size = 22 }) {
      return h('svg', {
        width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
        strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': 'true',
      },
      h('rect', { x: 3, y: 3, width: 7, height: 7, rx: 1.5 }),
      h('rect', { x: 14, y: 3, width: 7, height: 7, rx: 1.5 }),
      h('rect', { x: 3, y: 14, width: 7, height: 7, rx: 1.5 }),
      h('path', { d: 'm14.5 18 2 2 4-4.5' }))
    }

    function SidebarMark({ size = 18 }) {
      return h('span', { className: 'pc-side-mark', 'aria-hidden': 'true' }, h(BrandMark, { size }))
    }

    const CSS = `
.pc-root {
  position: relative; flex: 1 1 auto; width: 100%; height: 100%; display: flex; flex-direction: column; min-height: 0; min-width: 0;
  padding-top: var(--dsh-frame-top-clearance, 0px); box-sizing: border-box; overflow: hidden;
  background: var(--dsw-alias-bg-base); color: var(--dsw-alias-label-primary);
  font-family: inherit; font-size: 13px; line-height: 1.45;
}
.pc-root *, .pc-root *::before, .pc-root *::after { box-sizing: border-box; }
.pc-root:focus { outline: none; }
.pc-root h1, .pc-root h2, .pc-root h3, .pc-root p { margin: 0; }
.pc-root button, .pc-root input, .pc-root select { font: inherit; color: inherit; }
.pc-root .pc-sr { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0, 0, 0, 0); white-space: nowrap; border: 0; }
.pc-header { flex: 0 0 auto; display: flex; align-items: center; flex-wrap: wrap; gap: 10px 12px; padding: 10px 18px 8px; }
.pc-brand { flex: 0 0 auto; display: flex; align-items: center; gap: 10px; min-width: 0; }
.pc-logo { width: 34px; height: 34px; flex: 0 0 auto; display: grid; place-items: center; border-radius: 10px; background: color-mix(in srgb, var(--dsw-alias-brand-primary) 16%, transparent); color: var(--dsw-alias-brand-primary); }
.pc-title { font-size: 17px; line-height: 1.2; font-weight: 700; letter-spacing: .2px; }
.pc-subtitle { margin-top: 2px; font-size: 11px; color: var(--dsw-alias-label-secondary); white-space: nowrap; }
.pc-pathform { flex: 1 1 360px; min-width: 230px; display: flex; align-items: center; gap: 6px; }
.pc-pathform .pc-input { flex: 1 1 auto; min-width: 80px; font-family: ui-monospace, Consolas, monospace; font-size: 12px; }
.pc-headmeta { flex: 0 0 auto; display: flex; align-items: center; gap: 8px; margin-left: auto; }
.pc-status { display: inline-flex; align-items: center; gap: 6px; color: var(--dsw-alias-label-secondary); font-size: 12px; white-space: nowrap; }
.pc-dot { width: 7px; height: 7px; flex: 0 0 auto; border-radius: 50%; background: var(--dsw-alias-state-success-primary); }
.pc-dot.idle { background: var(--dsw-alias-state-idle-primary); }
.pc-dot.warn { background: var(--dsw-alias-state-warn-primary); }
.pc-dot.bad { background: var(--dsw-alias-state-error-primary); }
.pc-btn { display: inline-flex; align-items: center; justify-content: center; gap: 5px; min-height: 30px; padding: 0 10px; border: 1px solid var(--dsw-alias-border-l2); border-radius: 8px; background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-primary); cursor: pointer; white-space: nowrap; transition: background .15s, border-color .15s; }
.pc-btn:hover:not(:disabled) { background: var(--dsw-alias-bg-layer-2); border-color: var(--dsw-alias-brand-primary); }
.pc-btn:disabled { opacity: .5; cursor: default; }
.pc-btn.primary { border-color: var(--dsw-alias-brand-primary); background: color-mix(in srgb, var(--dsw-alias-brand-primary) 14%, var(--dsw-alias-bg-layer-1)); font-weight: 650; }
.pc-btn.danger { border-color: color-mix(in srgb, var(--dsw-alias-state-error-primary) 48%, var(--dsw-alias-border-l2)); background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 8%, var(--dsw-alias-bg-layer-1)); color: var(--dsw-alias-state-error-primary); }
.pc-btn.small { min-height: 26px; padding: 0 7px; font-size: 12px; }
.pc-btn.ghost { background: transparent; border-color: transparent; }
.pc-btn.ghost:hover:not(:disabled) { background: var(--dsw-alias-bg-layer-2); border-color: var(--dsw-alias-border-l1); }
.pc-icon-btn { flex: 0 0 auto; display: inline-flex; align-items: center; justify-content: center; width: 28px; height: 28px; padding: 0; border: 1px solid transparent; border-radius: 8px; background: transparent; color: var(--dsw-alias-label-secondary); cursor: pointer; }
.pc-icon-btn:hover:not(:disabled) { color: var(--dsw-alias-label-primary); background: var(--dsw-alias-bg-layer-2); border-color: var(--dsw-alias-border-l1); }
.pc-btn:focus-visible, .pc-icon-btn:focus-visible, .pc-input:focus-visible, .pc-select:focus-visible, .pc-tile:focus-visible, .pc-checkbox input:focus-visible, .pc-tier-option:focus-visible, .pc-tab:focus-visible, .pc-person-card:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 2px; }
.pc-input, .pc-select { height: 32px; min-width: 0; padding: 0 9px; border: 1px solid var(--dsw-alias-border-l2); border-radius: 8px; background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-primary); outline: none; }
.pc-input:hover, .pc-select:hover { border-color: var(--dsw-alias-label-secondary); }
.pc-input:focus, .pc-select:focus { border-color: var(--dsw-alias-brand-primary); }
.pc-input::placeholder { color: var(--dsw-alias-label-secondary); opacity: .8; }
.pc-toolbar { flex: 0 0 auto; display: flex; flex-direction: column; gap: 8px; padding: 0 18px 10px; border-bottom: 1px solid var(--dsw-alias-border-l1); }
.pc-toolrow { display: flex; align-items: center; gap: 6px 8px; flex-wrap: wrap; }
.pc-group { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.pc-actionrow { width: 100%; }
.pc-actionrow .pc-actiongroup { flex: 1 1 100%; min-width: 0; display: flex; flex-wrap: wrap; gap: 5px; }
.pc-actionrow .pc-btn { flex: 1 0 auto; min-width: max-content; min-height: 32px; padding: 0 10px; gap: 4px; overflow: visible; white-space: nowrap; font-size: 12px; }
.pc-actionrow .pc-btn > svg { display: block; }
.pc-actionrow .pc-divider { flex: 0 0 1px; margin: 0 2px; }
.pc-key { flex: 0 0 auto; padding: 1px 4px; border: 1px solid var(--dsw-alias-border-l2); border-radius: 4px; background: var(--dsw-alias-bg-base); color: var(--dsw-alias-label-secondary); font-family: ui-monospace, Consolas, monospace; font-size: 10px; font-weight: 500; line-height: 1.2; }
.pc-divider { width: 1px; height: 20px; background: var(--dsw-alias-border-l1); margin: 0 3px; }
.pc-matchrow { width: 100%; }
.pc-matchrow .pc-match { flex: 1 1 280px; min-width: 0; max-width: none; flex-wrap: wrap; }
.pc-matchrow .pc-match .pc-input { flex: 1 1 140px; min-width: 80px; }
.pc-matchrow > .pc-group:not(.pc-match) { display: contents; }
.pc-matchrow .pc-btn { flex: 0 0 auto; min-width: 84px; }
.pc-matchrow .pc-count { flex: 0 0 auto; max-width: 100%; min-width: 0; text-align: right; white-space: normal; overflow: visible; text-overflow: clip; }
.pc-matchrow .pc-zoom { flex: 0 0 auto; margin-left: 0; }
.pc-match { flex: 1 1 250px; min-width: 180px; max-width: 520px; }
.pc-count { color: var(--dsw-alias-label-secondary); font-size: 12px; white-space: nowrap; }
.pc-count strong { color: var(--dsw-alias-brand-primary); font-weight: 650; }
.pc-spacer { flex: 1 1 auto; }
.pc-zoom { display: inline-flex; align-items: center; gap: 3px; margin-left: auto; }
.pc-zoom-label { min-width: 82px; text-align: center; font-size: 12px; color: var(--dsw-alias-label-secondary); white-space: nowrap; }
.pc-banner { flex: 0 0 auto; display: flex; align-items: center; gap: 8px; margin: 8px 18px 0; padding: 8px 10px; border: 1px solid var(--dsw-alias-border-l2); border-radius: 10px; background: var(--dsw-alias-bg-layer-1); font-size: 12px; }
.pc-banner.error { border-color: color-mix(in srgb, var(--dsw-alias-state-error-primary) 45%, var(--dsw-alias-border-l2)); background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 7%, var(--dsw-alias-bg-layer-1)); }
.pc-banner.warn { border-color: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 45%, var(--dsw-alias-border-l2)); background: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 8%, var(--dsw-alias-bg-layer-1)); }
.pc-banner-text { flex: 1 1 auto; min-width: 0; overflow-wrap: anywhere; }
.pc-jobbar { flex: 0 0 auto; display: flex; align-items: center; gap: 10px; margin: 8px 18px 0; padding: 8px 10px; border: 1px solid var(--dsw-alias-border-l2); border-radius: 10px; background: var(--dsw-alias-bg-layer-1); }
.pc-jobtext { flex: 0 1 auto; min-width: 0; max-width: 45%; font-size: 12px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.pc-progress { flex: 1 1 auto; height: 6px; min-width: 80px; border-radius: 999px; overflow: hidden; background: var(--dsw-alias-bg-layer-2); }
.pc-progress > span { display: block; height: 100%; border-radius: inherit; background: var(--dsw-alias-brand-primary); transition: width .2s; }
.pc-progress.indeterminate > span { animation: pc-indeterminate 1.2s ease-in-out infinite; }
@keyframes pc-indeterminate { 0% { transform: translateX(-120%); } 100% { transform: translateX(320%); } }
.pc-jobnum { flex: 0 0 auto; font-size: 12px; color: var(--dsw-alias-label-secondary); font-variant-numeric: tabular-nums; }
.pc-grid-wrap { position: relative; flex: 1 1 auto; min-height: 0; min-width: 0; }
.pc-grid { position: absolute; inset: 0; overflow: auto; padding: 4px 0 28px 0; overscroll-behavior: contain; scrollbar-width: thin; }
.pc-grid-inner { position: relative; margin: 0 auto; }
.pc-group-header { position: absolute; z-index: 3; display: flex; align-items: center; gap: 8px; padding: 6px 8px 4px; color: var(--dsw-alias-label-secondary); font-size: 12px; pointer-events: none; }
.pc-group-check { flex: 0 0 auto; display: inline-flex; align-items: center; gap: 6px; color: var(--dsw-alias-label-secondary); white-space: nowrap; cursor: pointer; pointer-events: auto; }
.pc-group-check input { width: 15px; height: 15px; margin: 0; accent-color: var(--dsw-alias-brand-primary); cursor: pointer; }
.pc-group-name { font-size: 11px; line-height: 1.2; }
.pc-group-rule { flex: 1 1 auto; min-width: 24px; height: 1px; background: var(--dsw-alias-border-l2); }
.pc-group-target { flex: 0 0 auto; pointer-events: auto; min-height: 22px; height: 22px; padding: 0 7px; font-size: 11px; gap: 0; }
.pc-group-header.is-ungrouped .pc-group-name { font-weight: 600; }
.pc-group-progress { display: flex; flex-direction: column; gap: 10px; }
.pc-group-progress .pc-progress { width: 100%; height: 8px; min-width: 0; }
.pc-group-progress-meta { display: flex; justify-content: space-between; gap: 12px; font-size: 12px; color: var(--dsw-alias-label-secondary); font-variant-numeric: tabular-nums; }
.pc-tile { position: absolute; padding: 4px; border: 0; background: transparent; border-radius: 12px; cursor: pointer; text-align: left; }
.pc-tile-inner { position: relative; width: 100%; height: 100%; display: flex; align-items: center; justify-content: center; overflow: hidden; border: 1px solid var(--dsw-alias-border-l1); border-radius: 9px; background: var(--dsw-alias-bg-layer-2); transition: border-color .15s, box-shadow .15s; }
.pc-tile:hover .pc-tile-inner { border-color: var(--dsw-alias-brand-primary); }
.pc-tile.is-checked .pc-tile-inner { border-color: var(--dsw-alias-brand-primary); box-shadow: inset 0 0 0 2px var(--dsw-alias-brand-primary); }
.pc-tile img { display: block; width: 100%; height: 100%; object-fit: contain; user-select: none; -webkit-user-drag: none; transition: opacity .15s; }
.pc-tile-meta { position: absolute; z-index: 2; display: flex; align-items: center; gap: 5px; overflow: hidden; pointer-events: none; }
.pc-tile-name { flex: 0 1 auto; min-width: 0; max-width: 100%; padding: 3px 6px; border-radius: 6px; color: #fff; background: rgba(0, 0, 0, .68); font-size: 11px; line-height: 1.25; text-align: left; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; pointer-events: none; }
.pc-check { position: relative; flex: 0 0 auto; width: 22px; height: 22px; display: grid; place-items: center; border: 2px solid rgba(255, 255, 255, .95); border-radius: 7px; background: rgba(0, 0, 0, .45); color: transparent; opacity: 1; pointer-events: none; transition: background .12s, border-color .12s; }
.pc-tile:hover .pc-check, .pc-tile:focus-visible .pc-check { border-color: var(--dsw-alias-brand-primary); }
.pc-tile.is-checked .pc-check { border-color: var(--dsw-alias-brand-primary); background: var(--dsw-alias-brand-primary); color: var(--dsw-alias-bg-base); }
.pc-raw-badge { position: absolute; right: 7px; top: 7px; padding: 1px 5px; border: 1px solid var(--dsw-alias-border-l2); border-radius: 5px; background: var(--dsw-alias-bg-overlay); color: var(--dsw-alias-label-primary); font-size: 10px; font-weight: 700; letter-spacing: .4px; pointer-events: none; }
.pc-tile-fallback { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 6px; padding: 12px; color: var(--dsw-alias-label-secondary); font-size: 11px; text-align: center; }
.pc-tile-loading { width: 22px; height: 22px; border: 2px solid var(--dsw-alias-border-l2); border-top-color: var(--dsw-alias-brand-primary); border-radius: 50%; animation: pc-spin .9s linear infinite; }
@keyframes pc-spin { to { transform: rotate(360deg); } }
.pc-empty { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 10px; padding: 32px; color: var(--dsw-alias-label-secondary); text-align: center; pointer-events: none; }
.pc-empty-mark { width: 58px; height: 58px; display: grid; place-items: center; border: 1px solid var(--dsw-alias-border-l2); border-radius: 18px; background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-brand-primary); }
.pc-empty-title { font-size: 16px; font-weight: 650; color: var(--dsw-alias-label-primary); }
.pc-empty-hint { max-width: 480px; font-size: 12px; line-height: 1.65; }
.pc-grid-hint { position: absolute; right: 22px; bottom: 10px; padding: 4px 9px; border-radius: 999px; background: color-mix(in srgb, var(--dsw-alias-bg-base) 82%, transparent); color: var(--dsw-alias-label-secondary); font-size: 11px; pointer-events: none; }
.pc-toast { position: absolute; left: 50%; bottom: 18px; z-index: 3000; max-width: min(640px, calc(100% - 32px)); padding: 9px 14px; border: 1px solid var(--dsw-alias-border-l2); border-radius: 10px; background: var(--dsw-alias-bg-overlay); color: var(--dsw-alias-label-primary); box-shadow: 0 10px 34px color-mix(in srgb, var(--dsw-alias-label-primary) 18%, transparent); font-size: 12px; line-height: 1.5; text-align: center; transform: translateX(-50%); }
.pc-toast.error { border-color: var(--dsw-alias-state-error-primary); }
.pc-toast.success { border-color: var(--dsw-alias-state-success-primary); }
.pc-modal-overlay { position: absolute; inset: 0; z-index: 2000; display: flex; align-items: center; justify-content: center; padding: 20px 24px; background: color-mix(in srgb, var(--dsw-alias-bg-base) 60%, transparent); backdrop-filter: blur(2px); }
.pc-modal { width: 100%; max-height: 100%; display: flex; flex-direction: column; overflow: hidden; border: 1px solid var(--dsw-alias-border-l2); border-radius: 16px; background: var(--dsw-alias-bg-overlay); color: var(--dsw-alias-label-primary); box-shadow: 0 24px 70px color-mix(in srgb, var(--dsw-alias-label-primary) 24%, transparent); }
.pc-modal-head { flex: 0 0 auto; display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 14px 18px; border-bottom: 1px solid var(--dsw-alias-border-l1); }
.pc-modal-head h2 { font-size: 15px; font-weight: 650; }
.pc-modal-body { flex: 1 1 auto; min-height: 0; overflow: auto; padding: 16px 18px; }
.pc-modal-foot { flex: 0 0 auto; display: flex; align-items: center; justify-content: flex-end; gap: 8px; flex-wrap: wrap; padding: 12px 18px; border-top: 1px solid var(--dsw-alias-border-l1); }
.pc-form { display: flex; flex-direction: column; gap: 12px; }
.pc-field { display: flex; flex-direction: column; gap: 5px; min-width: 0; }
.pc-label { color: var(--dsw-alias-label-secondary); font-size: 12px; }
.pc-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.pc-hint { color: var(--dsw-alias-label-secondary); font-size: 11px; line-height: 1.6; }
.pc-error { color: var(--dsw-alias-state-error-primary); font-size: 12px; line-height: 1.55; }
.pc-num { width: 76px; height: 30px; padding: 0 6px; text-align: right; }
.pc-num.wide { width: 102px; }
.pc-row > .pc-label { display: inline-flex; align-items: center; gap: 5px; }
.pc-checkbox { display: inline-flex; align-items: center; gap: 4px; color: var(--dsw-alias-label-secondary); font-size: 12px; cursor: pointer; white-space: nowrap; }
.pc-checkbox input { accent-color: var(--dsw-alias-brand-primary); }
.pc-single-modal { width: min(1240px, 100%); height: min(820px, 100%); }
.pc-single-body { flex: 1 1 auto; min-height: 0; display: flex; overflow: hidden; }
.pc-single-preview { position: relative; flex: 1 1 auto; min-width: 0; min-height: 0; overflow: hidden; background: var(--dsw-alias-bg-base); }
.pc-edit-canvas { position: absolute; inset: 0; display: block; width: 100%; height: 100%; touch-action: none; user-select: none; -webkit-user-select: none; }
.pc-edit-canvas:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: -2px; }
.pc-single-loading { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 10px; padding: 24px; color: var(--dsw-alias-label-secondary); font-size: 12px; text-align: center; }
.pc-edit-hint { position: absolute; left: 12px; right: 12px; bottom: 8px; padding: 6px 10px; border-radius: 10px; background: rgba(0, 0, 0, .58); color: #fff; font-size: 11px; line-height: 1.45; text-align: center; pointer-events: none; }
.pc-single-editor { flex: 0 0 350px; width: 350px; display: flex; flex-direction: column; gap: 11px; overflow: auto; padding: 13px 16px; border-left: 1px solid var(--dsw-alias-border-l1); }
.pc-section-title { margin-bottom: 5px; font-size: 12px; font-weight: 650; letter-spacing: .2px; color: var(--dsw-alias-label-primary); }
.pc-section { border-bottom: 1px solid var(--dsw-alias-border-l1); padding-bottom: 10px; }
.pc-section:last-of-type { border-bottom: 0; padding-bottom: 0; }
  .pc-cover-warning { padding: 7px 9px; border: 1px solid color-mix(in srgb, var(--dsw-alias-state-warn-primary) 45%, var(--dsw-alias-border-l2)); border-radius: 8px; background: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 8%, var(--dsw-alias-bg-layer-1)); color: var(--dsw-alias-state-warn-primary); font-size: 12px; }
  .pc-ai-warnings { display: flex; flex-direction: column; gap: 5px; }
  .pc-ai-warning { display: flex; align-items: center; gap: 6px; color: var(--dsw-alias-state-warn-primary); font-size: 12px; line-height: 1.45; }
  .pc-ai-warning svg { flex: 0 0 auto; }
  .pc-ai-cost { display: flex; flex-direction: column; gap: 6px; padding: 10px 12px; border: 1px solid var(--dsw-alias-border-l2); border-radius: 10px; background: var(--dsw-alias-bg-layer-1); }
  .pc-ai-cost-title { font-size: 12px; font-weight: 650; }
  .pc-ai-cost-row { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; font-size: 13px; }
  .pc-ai-cost-row strong { font-variant-numeric: tabular-nums; }
.pc-tier-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; }
.pc-tier-option { display: flex; flex-direction: column; align-items: flex-start; gap: 5px; min-width: 0; padding: 10px 11px; border: 1px solid var(--dsw-alias-border-l2); border-radius: 10px; background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-primary); text-align: left; cursor: pointer; }
.pc-tier-option:hover { border-color: var(--dsw-alias-brand-primary); background: var(--dsw-alias-bg-layer-2); }
.pc-tier-option.is-selected { border-color: var(--dsw-alias-brand-primary); background: color-mix(in srgb, var(--dsw-alias-brand-primary) 10%, var(--dsw-alias-bg-layer-1)); box-shadow: inset 0 0 0 1px var(--dsw-alias-brand-primary); }
.pc-tier-option-title { display: flex; align-items: center; gap: 5px; font-size: 12px; font-weight: 650; }
.pc-tier-option-title svg { flex: 0 0 auto; color: var(--dsw-alias-brand-primary); }
.pc-tier-option-meta { color: var(--dsw-alias-label-secondary); font-size: 10.5px; line-height: 1.55; font-variant-numeric: tabular-nums; }
.pc-tier-settings { display: flex; flex-direction: column; gap: 8px; }
.pc-tier-setting { display: flex; flex-direction: column; gap: 6px; padding: 9px 10px; border: 1px solid var(--dsw-alias-border-l1); border-radius: 10px; background: var(--dsw-alias-bg-layer-1); }
.pc-tier-setting-title { font-size: 12px; font-weight: 650; }
.pc-tier-fields { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 8px; }
.pc-tier-fields .pc-field { gap: 3px; }
.pc-tier-fields .pc-label { font-size: 11px; }
.pc-tier-fields .pc-input { width: 100%; height: 30px; padding: 0 7px; }
.pc-face-fields { grid-template-columns: repeat(3, minmax(0, 1fr)); }
.pc-tabs { display: flex; align-items: center; gap: 4px; border-bottom: 1px solid var(--dsw-alias-border-l1); }
.pc-tab { position: relative; min-height: 34px; padding: 0 14px; border: 0; border-radius: 8px 8px 0 0; background: transparent; color: var(--dsw-alias-label-secondary); cursor: pointer; font-weight: 550; }
.pc-tab:hover { background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-primary); }
.pc-tab.is-active { color: var(--dsw-alias-brand-primary); font-weight: 700; }
.pc-tab.is-active::after { content: ''; position: absolute; left: 10px; right: 10px; bottom: -1px; height: 2px; border-radius: 2px; background: var(--dsw-alias-brand-primary); }
.pc-people-summary { padding: 8px 10px; border: 1px solid var(--dsw-alias-border-l2); border-radius: 10px; background: var(--dsw-alias-bg-layer-1); font-size: 12px; line-height: 1.55; }
.pc-person-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(145px, 1fr)); gap: 10px; align-items: start; }
.pc-person-card { display: flex; flex-direction: column; align-items: flex-start; gap: 4px; min-width: 0; padding: 0 0 8px; overflow: hidden; border: 1px solid var(--dsw-alias-border-l2); border-radius: 11px; background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-primary); text-align: left; cursor: pointer; transition: border-color .15s, background .15s; }
.pc-person-card:hover { border-color: var(--dsw-alias-brand-primary); background: var(--dsw-alias-bg-layer-2); }
.pc-person-cover { display: block; width: 100%; height: 118px; object-fit: cover; background: var(--dsw-alias-bg-base); }
.pc-person-name { max-width: 100%; padding: 0 8px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12px; font-weight: 650; }
.pc-person-count { padding: 0 8px; color: var(--dsw-alias-label-secondary); font-size: 11px; }
.pc-person-badge { margin: 0 8px; padding: 1px 6px; border-radius: 999px; background: color-mix(in srgb, var(--dsw-alias-brand-primary) 12%, transparent); color: var(--dsw-alias-label-secondary); font-size: 10px; line-height: 1.5; }
.pc-coverage-status { flex: 0 0 auto; display: flex; align-items: center; gap: 6px; min-height: 32px; padding: 5px 9px; border: 1px solid var(--dsw-alias-border-l2); border-radius: 8px; font-size: 12px; line-height: 1.35; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.pc-coverage-status.is-covered { border-color: color-mix(in srgb, var(--dsw-alias-state-success-primary) 42%, var(--dsw-alias-border-l2)); background: color-mix(in srgb, var(--dsw-alias-state-success-primary) 8%, var(--dsw-alias-bg-layer-1)); color: var(--dsw-alias-state-success-primary); }
.pc-coverage-status.is-uncovered { border-color: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 45%, var(--dsw-alias-border-l2)); background: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 8%, var(--dsw-alias-bg-layer-1)); color: var(--dsw-alias-state-warn-primary); }
.pc-cover-confirm { padding: 9px 10px; border: 1px solid color-mix(in srgb, var(--dsw-alias-state-warn-primary) 45%, var(--dsw-alias-border-l2)); border-radius: 9px; background: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 8%, var(--dsw-alias-bg-layer-1)); display: flex; flex-direction: column; gap: 8px; font-size: 12px; }
.pc-outcome-files { margin-top: 8px; padding: 8px 10px; max-height: 150px; overflow: auto; border: 1px solid var(--dsw-alias-border-l1); border-radius: 8px; background: var(--dsw-alias-bg-layer-1); font-family: ui-monospace, Consolas, monospace; font-size: 11px; line-height: 1.65; white-space: pre-wrap; overflow-wrap: anywhere; }
.pc-outcome-list { margin-top: 6px; padding-left: 18px; font-size: 12px; line-height: 1.65; color: var(--dsw-alias-label-secondary); }
.pc-outcome-list li { overflow-wrap: anywhere; }
.pc-side-mark { display: inline-flex; align-items: center; justify-content: center; }
@media (max-width: 980px) {
  .pc-single-editor { flex-basis: 300px; width: 300px; }
  .pc-subtitle { display: none; }
}
@media (max-width: 760px) {
  .pc-modal-overlay { padding: 10px; }
  .pc-single-modal { height: 100%; }
  .pc-single-body { flex-direction: column; overflow: auto; }
  .pc-single-preview { flex: 0 0 auto; height: 280px; min-height: 220px; }
  .pc-single-editor { flex: 0 0 auto; width: 100%; border-left: 0; border-top: 1px solid var(--dsw-alias-border-l1); overflow: visible; }
  .pc-tier-grid { grid-template-columns: 1fr; }
  .pc-tier-fields { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .pc-face-fields { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
.pc-header .pc-btn,
.pc-header .pc-icon-btn,
.pc-banner .pc-btn,
.pc-banner .pc-icon-btn,
.pc-toolbar .pc-btn,
.pc-toolbar .pc-icon-btn,
.pc-jobbar .pc-btn,
.pc-group-header .pc-btn {
  height: 32px;
  min-height: 32px;
}
.pc-header .pc-icon-btn,
.pc-banner .pc-icon-btn,
.pc-toolbar .pc-icon-btn { width: 32px; }
`
    // </style>

    function Modal({ title, children, footer, onClose, width = 520, className = '', bodyClassName = '', labelledBy, suspended = false }) {
      const dialogRef = useRef(null)
      const closeRef = useRef(onClose)
      closeRef.current = onClose
      const suspendedRef = useRef(suspended)
      suspendedRef.current = suspended
      useEffect(() => {
        const previous = document.activeElement
        const dialog = dialogRef.current
        const focusables = () => {
          if (!dialog) return []
          return Array.from(dialog.querySelectorAll('button, input, select, textarea, a[href], [tabindex]:not([tabindex="-1"])'))
            .filter((el) => !el.disabled && el.getAttribute('aria-hidden') !== 'true' && el.getClientRects().length > 0)
        }
        const timer = setTimeout(() => {
          if (!dialog) return
          const body = dialog.querySelector('.pc-modal-body')
          const first = dialog.querySelector('[data-autofocus="true"]')
            || (body && body.querySelector('button, input, select, textarea, a[href], [tabindex]:not([tabindex="-1"])'))
            || focusables()[0]
          if (first && typeof first.focus === 'function') first.focus()
        }, 0)
        const onKeyDown = (event) => {
          if (suspendedRef.current) return
          if (event.key === 'Escape') {
            event.preventDefault()
            event.stopPropagation()
            if (closeRef.current) closeRef.current()
            return
          }
          if (event.key !== 'Tab') return
          const items = focusables()
          if (items.length === 0) {
            event.preventDefault()
            return
          }
          const first = items[0]
          const last = items[items.length - 1]
          if (event.shiftKey && (document.activeElement === first || !dialog.contains(document.activeElement))) {
            event.preventDefault()
            last.focus()
          } else if (!event.shiftKey && (document.activeElement === last || !dialog.contains(document.activeElement))) {
            event.preventDefault()
            first.focus()
          }
        }
        document.addEventListener('keydown', onKeyDown, true)
        return () => {
          clearTimeout(timer)
          document.removeEventListener('keydown', onKeyDown, true)
          if (previous && typeof previous.focus === 'function' && previous.isConnected) {
            try { previous.focus({ preventScroll: true }) } catch { /* ignore */ }
          }
        }
      }, [])
      return h('div', { className: 'pc-modal-overlay' },
        h('div', {
          className: 'pc-modal ' + className, style: { maxWidth: width }, role: 'dialog', 'aria-modal': 'true',
          'aria-label': title, ref: dialogRef,
        },
        h('div', { className: 'pc-modal-head' },
          h('h2', null, title),
          h('button', { type: 'button', className: 'pc-icon-btn', title: tr('关闭 (Esc)'), 'aria-label': tr('关闭 (Esc)'), onClick: onClose }, icon('close', 17))),
        h('div', { className: 'pc-modal-body ' + bodyClassName }, children),
        footer ? h('div', { className: 'pc-modal-foot' }, footer) : null))
    }

    class ImageLoadController {
      constructor(notify) {
        this.notify = notify
        this.entries = new Map()
        this.active = new Map()
        this.desired = new Map()
        this.order = []
        this.queue = []
        this.workers = { thumb: 4, image: 2 }
        this.cacheLimit = 80
        this.loadAll = false
        this.focusIndex = 0
        this.stopped = false
      }

      _emit() {
        if (this.stopped) return
        try { if (this.notify) this.notify() } catch { /* ignore notification errors */ }
      }

      configure({ previewWorkers, hqWorkers, previewCacheSize, loadAllThumbnails } = {}) {
        const next = {
          thumb: clamp(Math.trunc(Number(previewWorkers) || 4), 1, 8),
          image: clamp(Math.trunc(Number(hqWorkers) || 2), 1, 4),
        }
        const nextCache = clamp(Math.trunc(Number(previewCacheSize) || 80), 8, 2000)
        const nextLoadAll = loadAllThumbnails === true
        let changed = false
        if (next.thumb !== this.workers.thumb) { this.workers.thumb = next.thumb; changed = true }
        if (next.image !== this.workers.image) { this.workers.image = next.image; changed = true }
        if (nextCache !== this.cacheLimit) { this.cacheLimit = nextCache; changed = true }
        if (nextLoadAll !== this.loadAll) { this.loadAll = nextLoadAll; changed = true }
        if (changed) {
          this.evict()
          this.schedule()
          this._emit()
        }
      }

      clear() {
        for (const slot of this.active.values()) {
          try { slot.controller.abort() } catch { /* ignore */ }
        }
        this.active.clear()
        for (const entry of this.entries.values()) {
          if (!entry.url) continue
          try { URL.revokeObjectURL(entry.url) } catch { /* ignore */ }
        }
        this.entries.clear()
        this.desired.clear()
        this.order = []
        this.queue = []
        this._emit()
      }

      invalidateNames(names) {
        const wanted = names instanceof Set ? names : new Set(names || [])
        if (wanted.size === 0) return
        for (const [key, slot] of [...this.active]) {
          const task = this.desired.get(key)
          if (!task || !wanted.has(task.name)) continue
          try { slot.controller.abort() } catch { /* ignore */ }
          this.active.delete(key)
        }
        for (const [key, entry] of [...this.entries]) {
          if (!wanted.has(entry.name)) continue
          if (entry.url) {
            try { URL.revokeObjectURL(entry.url) } catch { /* ignore */ }
          }
          this.entries.delete(key)
        }
        this.schedule()
        this._emit()
      }

      stop() {
        this.stopped = true
        this.clear()
        this.notify = null
      }

      setDesired(tasks, focusIndex = 0) {
        if (this.stopped) return
        const map = new Map()
        const order = []
        for (const task of tasks) {
          if (!task || !task.key || map.has(task.key)) continue
          map.set(task.key, task)
          order.push(task.key)
        }
        this.desired = map
        this.order = order
        this.focusIndex = Number.isFinite(focusIndex) ? focusIndex : 0
        for (const [key, slot] of [...this.active]) {
          if (map.has(key)) continue
          try { slot.controller.abort() } catch { /* ignore */ }
          if (this.active.get(key)?.controller === slot.controller) this.active.delete(key)
        }
        this.evict()
        this.schedule()
        this._emit()
      }

      getDisplay(key) {
        const entry = this.entries.get(key)
        if (entry) return entry
        if (this.active.has(key)) return { state: 'loading' }
        return { state: 'queued' }
      }

      summary() {
        let ready = 0
        let error = 0
        let active = 0
        let queued = 0
        let kind = 'thumb'
        for (const key of this.order) {
          const task = this.desired.get(key)
          if (!task) continue
          kind = task.kind
          const entry = this.entries.get(key)
          if (entry) {
            if (entry.state === 'ready') ready += 1
            else if (entry.state === 'error') error += 1
          } else if (this.active.has(key)) active += 1
          else queued += 1
        }
        return { ready, error, active, queued, total: this.order.length, kind }
      }

      _start(task) {
        const controller = new AbortController()
        this.active.set(task.key, { controller, kind: task.kind })
        const finish = (ok, payload) => {
          if (this.active.get(task.key)?.controller !== controller) return
          this.active.delete(task.key)
          if (this.stopped) return
          if (ok) {
            const previous = this.entries.get(task.key)
            if (previous && previous.url) {
              try { URL.revokeObjectURL(previous.url) } catch { /* ignore */ }
            }
            this.entries.set(task.key, {
              key: task.key, state: 'ready', url: payload, kind: task.kind, index: task.index,
              folder: task.folder, name: task.name, lastUsed: Date.now(),
            })
          } else if (payload && payload.name !== 'AbortError' && this.desired.has(task.key)) {
            this.entries.set(task.key, {
              key: task.key, state: 'error', error: payload.message || String(payload), kind: task.kind, index: task.index,
              folder: task.folder, name: task.name, lastUsed: Date.now(),
            })
          }
          this.evict()
          this.schedule()
          this._emit()
        }
        let request
        try { request = fetch(task.url, { signal: controller.signal }) } catch (error) { request = Promise.reject(error) }
        request.then(async (response) => {
            if (!response.ok) {
              let message = 'HTTP ' + response.status
              try {
                const data = await response.json()
                if (data && data.error) message = data.error
              } catch { /* ignore non-JSON error body */ }
              const error = new Error(message)
              error.name = 'LoadError'
              throw error
            }
            const blob = await response.blob()
            if (controller.signal.aborted || this.stopped) return
            finish(true, URL.createObjectURL(blob))
        }).catch((error) => {
            if (controller.signal.aborted || this.stopped) {
              if (this.active.get(task.key)?.controller === controller) this.active.delete(task.key)
              if (!this.stopped) {
                this.schedule()
                this._emit()
              }
              return
            }
            finish(false, error)
        })
      }

      schedule() {
        if (this.stopped) return
        const counts = { thumb: 0, image: 0 }
        for (const slot of this.active.values()) counts[slot.kind] = (counts[slot.kind] || 0) + 1
        const queue = []
        for (const key of this.order) {
          const task = this.desired.get(key)
          if (!task || this.active.has(key)) continue
          const entry = this.entries.get(key)
          if (entry && (entry.state === 'ready' || entry.state === 'error')) continue
          const limit = task.kind === 'image' ? this.workers.image : this.workers.thumb
          if ((counts[task.kind] || 0) >= limit) {
            queue.push(task)
            continue
          }
          counts[task.kind] = (counts[task.kind] || 0) + 1
          this._start(task)
        }
        this.queue = queue
      }

      evict() {
        const limits = { image: 3, thumb: this.loadAll ? Infinity : this.cacheLimit }
        for (const kind of ['thumb', 'image']) {
          const limit = limits[kind]
          if (!Number.isFinite(limit)) continue
          const ready = [...this.entries.values()].filter((entry) => entry.state === 'ready' && entry.kind === kind)
          if (ready.length <= limit) continue
          const candidates = ready.filter((entry) => !this.desired.has(entry.key))
          candidates.sort((a, b) => {
            const da = Math.abs((a.index ?? 0) - this.focusIndex)
            const db = Math.abs((b.index ?? 0) - this.focusIndex)
            return db - da || a.lastUsed - b.lastUsed
          })
          let count = ready.length
          while (count > limit && candidates.length > 0) {
            const victim = candidates.shift()
            try { URL.revokeObjectURL(victim.url) } catch { /* ignore */ }
            this.entries.delete(victim.key)
            count -= 1
          }
        }
      }
    }

    function Tile({ item, index, left, top, tile, checked, rawUnavailable, display, metaLeft = 6, metaBottom = 6, metaMaxWidth, metaVisible = true, onToggle, onDoubleClick }) {
      const url = display && display.state === 'ready' ? display.url : null
      const [decodeFailed, setDecodeFailed] = useState(false)
      useEffect(() => { setDecodeFailed(false) }, [url])
      const failed = (display && display.state === 'error') || decodeFailed
      const errorText = item.kind === 'raw' && rawUnavailable ? tr('需要 rawpy 才能读取 RAW') : tr('读取失败')
      const errorDetail = display && typeof display.error === 'string' ? display.error : ''
      return h('button', {
        type: 'button', role: 'checkbox', 'aria-checked': checked ? 'true' : 'false',
        'aria-label': item.name + ' — ' + tr(checked ? '已选' : '未选') + (failed ? ' — ' + errorText : ''),
        title: (failed && errorDetail ? item.name + ' — ' + errorDetail : item.name) + ' — ' + tr('单击勾选 · Shift+单击范围选择 · 双击放大单列'),
        className: 'pc-tile' + (checked ? ' is-checked' : ''),
        style: { left: left + 'px', top: top + 'px', width: tile + 'px', height: tile + 'px' },
        onClick: (event) => onToggle(index, event.shiftKey),
        onDoubleClick: (event) => {
          event.preventDefault()
          if (onDoubleClick) onDoubleClick(index, event)
        },
        onKeyDown: (event) => {
          if (event.shiftKey && (event.key === 'Enter' || event.key === ' ')) {
            event.preventDefault()
            event.stopPropagation()
            onToggle(index, true)
          }
        },
      },
      h('div', { className: 'pc-tile-inner' },
        failed ? h('div', { className: 'pc-tile-fallback', 'aria-hidden': 'true' },
          icon('warning', 20), h('span', null, errorText)) : null,
        !failed && !url ? h('div', { className: 'pc-tile-fallback', 'aria-hidden': 'true' },
          h('span', { className: 'pc-tile-loading' })) : null,
        url && !failed ? h('img', {
          src: url, alt: '', draggable: false, decoding: 'async',
          onError: () => setDecodeFailed(true),
        }) : null,
        item.kind === 'raw' && !failed ? h('span', { className: 'pc-raw-badge' }, 'RAW') : null),
      h('div', {
        className: 'pc-tile-meta', 'aria-hidden': 'true',
        style: {
          left: metaLeft + 'px', bottom: metaBottom + 'px',
          maxWidth: Math.max(0, metaMaxWidth === undefined ? tile - 12 : metaMaxWidth) + 'px',
          visibility: metaVisible ? 'visible' : 'hidden',
        },
      },
      h('span', { className: 'pc-check' }, icon('check', 14)),
      h('div', { className: 'pc-tile-name' }, item.name)))
    }

    // 单图编辑：把原版 ImageEditView 的缩放/旋转/平移与导出区域语义移植到 Canvas。
    function isCovered(transform, rect, sourceW, sourceH) {
      const rad = transform.angle * Math.PI / 180
      const cos = Math.cos(rad)
      const sin = Math.sin(rad)
      const hw = sourceW * transform.scale / 2
      const hh = sourceH * transform.scale / 2
      const quad = [[-hw, -hh], [hw, -hh], [hw, hh], [-hw, hh]].map(([x, y]) => ({
        x: transform.center.x + x * cos - y * sin,
        y: transform.center.y + x * sin + y * cos,
      }))
      const pointInQuad = (point) => {
        let sign = 0
        for (let i = 0; i < 4; i += 1) {
          const a = quad[i]
          const b = quad[(i + 1) % 4]
          const cross = (b.x - a.x) * (point.y - a.y) - (b.y - a.y) * (point.x - a.x)
          if (Math.abs(cross) < 1e-9) continue
          const current = cross > 0 ? 1 : -1
          if (sign === 0) sign = current
          else if (current !== sign) return false
        }
        return true
      }
      return [
        { x: rect.x, y: rect.y }, { x: rect.x + rect.w, y: rect.y },
        { x: rect.x + rect.w, y: rect.y + rect.h }, { x: rect.x, y: rect.y + rect.h },
      ].every(pointInQuad)
    }
    function SingleExportDialog({ folder, item, prefs, onClose, onStart, onPickDirectory }) {
      const [source, setSource] = useState(null)
      const [phase, setPhase] = useState('loading')
      const [loadError, setLoadError] = useState('')
      const [canvasSize, setCanvasSize] = useState({ w: 0, h: 0 })
      const [view, setView] = useState({ scale: 1, panX: 0, panY: 0 })
      const [transform, setTransform] = useState({ center: { x: 0, y: 0 }, scale: 1, angle: 0 })
      const [rect, setRect] = useState({ x: 0, y: 0, w: 1, h: 1 })
      const [outSize, setOutSize] = useState({ w: 1, h: 1 })
      const [widthInput, setWidthInput] = useState('')
      const [heightInput, setHeightInput] = useState('')
      const [lockAspect, setLockAspect] = useState(true)
      const [xCountInput, setXCountInput] = useState('1')
      const [xGapInput, setXGapInput] = useState('0')
      const [yCountInput, setYCountInput] = useState('1')
      const [yGapInput, setYGapInput] = useState('0')
      const [format, setFormat] = useState(prefs.exportFormat === 'png' ? 'png' : 'jpg')
      const [maxSize, setMaxSize] = useState(prefs.exportMaxMB || '')
      // 单图导出默认回到当前图片所在文件夹；上次导出目录只供其他批量导出模式参考。
      const [outDir, setOutDir] = useState(folder)
      const [stem, setStem] = useState(fileStem(item.name))
      const [formError, setFormError] = useState('')
      const [pendingExport, setPendingExport] = useState(false)
      const [scaleInput, setScaleInput] = useState('100')
      const [angleInput, setAngleInput] = useState('0')
      const [centerXInput, setCenterXInput] = useState('')
      const [centerYInput, setCenterYInput] = useState('')
      const previewRef = useRef(null)
      const canvasRef = useRef(null)
      const dragRef = useRef(null)
      const panRef = useRef(null)
      const stemEditedRef = useRef(false)
      const suffix = format === 'png' ? '.png' : '.jpg'

      useEffect(() => {
        let cancelled = false
        setPhase('loading')
        setLoadError('')
        const img = new Image()
        img.decoding = 'async'
        img.onload = () => {
          if (cancelled) return
          const sw = img.naturalWidth || 0
          const sh = img.naturalHeight || 0
          if (!sw || !sh) {
            setPhase('error')
            setLoadError(tr('无法读取完整图片：{name}', { name: item.name }))
            return
          }
          setSource({ img, width: sw, height: sh })
          setWidthInput(String(sw))
          setHeightInput(String(sh))
          setOutSize({ w: sw, h: sh })
          setRect({ x: 0, y: 0, w: sw, h: sh })
          setTransform({ center: { x: sw / 2, y: sh / 2 }, scale: 1, angle: 0 })
          setScaleInput('100')
          setAngleInput('0')
          setCenterXInput(String(Math.round(sw / 2 * 100) / 100))
          setCenterYInput(String(Math.round(sh / 2 * 100) / 100))
          setView({ scale: 1, panX: 0, panY: 0 })
          setPhase('ready')
        }
        img.onerror = () => {
          if (cancelled) return
          setPhase('error')
          setLoadError(tr('无法读取完整图片：{name}', { name: item.name }))
        }
        img.src = apiUrl('/image', { folder, name: item.name, edge: 0, v: item.version })
        return () => { cancelled = true; img.onload = null; img.onerror = null }
      }, [folder, item.name, item.version])

      useEffect(() => {
        const el = previewRef.current
        if (!el) return undefined
        const sync = () => {
          const w = Math.max(1, Math.round(el.clientWidth))
          const h = Math.max(1, Math.round(el.clientHeight))
          setCanvasSize((prev) => (prev.w === w && prev.h === h ? prev : { w, h }))
        }
        sync()
        if (typeof ResizeObserver !== 'undefined') {
          const observer = new ResizeObserver(sync)
          observer.observe(el)
          return () => observer.disconnect()
        }
        window.addEventListener('resize', sync)
        return () => window.removeEventListener('resize', sync)
      }, [])

      useEffect(() => {
        if (!source || canvasSize.w < 2 || canvasSize.h < 2) return
        const fit = Math.max(0.01, Math.min(canvasSize.w * 0.9 / Math.max(rect.w, 1), canvasSize.h * 0.9 / Math.max(rect.h, 1)))
        setView({ scale: fit, panX: 0, panY: 0 })
      }, [source, canvasSize.w, canvasSize.h])

      const sliceX = Math.max(1, parseLooseInt(xCountInput, 1))
      const sliceXGap = Math.max(0, parseLooseInt(xGapInput, 0))
      const sliceY = Math.max(1, parseLooseInt(yCountInput, 1))
      const sliceYGap = Math.max(0, parseLooseInt(yGapInput, 0))

      const viewTransform = () => {
        const scale = view.scale
        const centerX = rect.x + rect.w / 2
        const centerY = rect.y + rect.h / 2
        return {
          scale,
          tx: canvasSize.w / 2 - centerX * scale + view.panX,
          ty: canvasSize.h / 2 - centerY * scale + view.panY,
        }
      }
      const sceneToCanvas = (point) => {
        const vt = viewTransform()
        return { x: vt.tx + point.x * vt.scale, y: vt.ty + point.y * vt.scale }
      }
      const canvasToScene = (point) => {
        const vt = viewTransform()
        return { x: (point.x - vt.tx) / vt.scale, y: (point.y - vt.ty) / vt.scale }
      }
      const cornerPoints = () => {
        if (!source) return []
        const rad = transform.angle * Math.PI / 180
        const cos = Math.cos(rad)
        const sin = Math.sin(rad)
        const hw = source.width * transform.scale / 2
        const hh = source.height * transform.scale / 2
        return [[-hw, -hh], [hw, -hh], [hw, hh], [-hw, hh]].map(([x, y]) => ({
          x: transform.center.x + x * cos - y * sin,
          y: transform.center.y + x * sin + y * cos,
        }))
      }
      const midPoints = () => {
        const corners = cornerPoints()
        if (corners.length !== 4) return []
        return [
          { x: (corners[0].x + corners[1].x) / 2, y: (corners[0].y + corners[1].y) / 2 },
          { x: (corners[1].x + corners[2].x) / 2, y: (corners[1].y + corners[2].y) / 2 },
          { x: (corners[2].x + corners[3].x) / 2, y: (corners[2].y + corners[3].y) / 2 },
          { x: (corners[3].x + corners[0].x) / 2, y: (corners[3].y + corners[0].y) / 2 },
        ]
      }
      const handlePoints = () => {
        const list = []
        cornerPoints().forEach((point, index) => {
          const screen = sceneToCanvas(point)
          list.push({ kind: 'corner', index, x: screen.x, y: screen.y })
        })
        midPoints().forEach((point, index) => {
          const screen = sceneToCanvas(point)
          list.push({ kind: 'rotate', index, x: screen.x, y: screen.y })
        })
        return list
      }
      const pointInImage = (point) => {
        if (!source) return false
        const dx = point.x - transform.center.x
        const dy = point.y - transform.center.y
        const rad = -transform.angle * Math.PI / 180
        const localX = dx * Math.cos(rad) - dy * Math.sin(rad)
        const localY = dx * Math.sin(rad) + dy * Math.cos(rad)
        return Math.abs(localX) <= source.width * transform.scale / 2 && Math.abs(localY) <= source.height * transform.scale / 2
      }
      const covered = !source || isCovered(transform, rect, source.width, source.height)

      const applyOutSize = (w, h) => {
        if (!(w > 0) || !(h > 0)) return
        setOutSize({ w, h })
        setRect((prev) => {
          const cx = prev.x + prev.w / 2
          const cy = prev.y + prev.h / 2
          const nextH = prev.w * h / w
          return { x: cx - prev.w / 2, y: cy - nextH / 2, w: prev.w, h: nextH }
        })
      }

      const onWidthInput = (value) => {
        setWidthInput(value)
        setPendingExport(false)
        const w = parseStrictInt(value)
        if (!(w > 0) || !source) return
        let h
        if (lockAspect) {
          h = Math.max(1, Math.round(w * source.height / source.width))
          setHeightInput(String(h))
        } else {
          h = parseStrictInt(heightInput)
          if (!(h > 0)) return
        }
        applyOutSize(w, h)
      }
      const onHeightInput = (value) => {
        setHeightInput(value)
        setPendingExport(false)
        const h = parseStrictInt(value)
        if (!(h > 0) || !source) return
        let w
        if (lockAspect) {
          w = Math.max(1, Math.round(h * source.width / source.height))
          setWidthInput(String(w))
        } else {
          w = parseStrictInt(widthInput)
          if (!(w > 0)) return
        }
        applyOutSize(w, h)
      }
      const onLockChange = (checked) => {
        setLockAspect(checked)
        if (checked && source) {
          const w = parseStrictInt(widthInput)
          if (w > 0) {
            const h = Math.max(1, Math.round(w * source.height / source.width))
            setHeightInput(String(h))
            applyOutSize(w, h)
          }
        }
      }
      const onScaleInput = (value) => {
        setScaleInput(value)
        setPendingExport(false)
        const percent = Number(value)
        if (Number.isFinite(percent) && percent > 0) setTransform((prev) => ({ ...prev, scale: percent / 100 }))
      }
      const onAngleInput = (value) => {
        setAngleInput(value)
        setPendingExport(false)
        const degrees = Number(value)
        if (Number.isFinite(degrees)) setTransform((prev) => ({ ...prev, angle: degrees }))
      }
      const onCenterXInput = (value) => {
        setCenterXInput(value)
        setPendingExport(false)
        const x = Number(value)
        if (Number.isFinite(x)) setTransform((prev) => ({ ...prev, center: { ...prev.center, x } }))
      }
      const onCenterYInput = (value) => {
        setCenterYInput(value)
        setPendingExport(false)
        const y = Number(value)
        if (Number.isFinite(y)) setTransform((prev) => ({ ...prev, center: { ...prev.center, y } }))
      }
      useEffect(() => {
        if (covered) setPendingExport(false)
      }, [covered])

      const resetAll = () => {
        if (!source) return
        setWidthInput(String(source.width))
        setHeightInput(String(source.height))
        setLockAspect(true)
        setXCountInput('1')
        setXGapInput('0')
        setYCountInput('1')
        setYGapInput('0')
        setFormat(prefs.exportFormat === 'png' ? 'png' : 'jpg')
        setMaxSize(prefs.exportMaxMB || '')
        setOutDir(folder)
        setStem(fileStem(item.name))
        stemEditedRef.current = false
        setFormError('')
        setPendingExport(false)
        setOutSize({ w: source.width, h: source.height })
        const nextRect = { x: 0, y: 0, w: source.width, h: source.height }
        setRect(nextRect)
        setTransform({ center: { x: source.width / 2, y: source.height / 2 }, scale: 1, angle: 0 })
        setScaleInput('100')
        setAngleInput('0')
        setCenterXInput(String(Math.round(source.width / 2 * 100) / 100))
        setCenterYInput(String(Math.round(source.height / 2 * 100) / 100))
        if (canvasSize.w > 1 && canvasSize.h > 1) {
          const fit = Math.max(0.01, Math.min(canvasSize.w * 0.9 / source.width, canvasSize.h * 0.9 / source.height))
          setView({ scale: fit, panX: 0, panY: 0 })
        }
      }

      // 绘制编辑器：区域外变暗，区域内的红色会在原图未覆盖处露出。
      useEffect(() => {
        const canvas = canvasRef.current
        if (!canvas || !source || canvasSize.w < 1 || canvasSize.h < 1) return
        const dpr = window.devicePixelRatio || 1
        const w = canvasSize.w
        const height = canvasSize.h
        canvas.width = Math.max(1, Math.round(w * dpr))
        canvas.height = Math.max(1, Math.round(height * dpr))
        const ctx = canvas.getContext('2d')
        if (!ctx) return
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
        const styles = window.getComputedStyle(canvas)
        const bg = styles.getPropertyValue('--dsw-alias-bg-base').trim() || '#141519'
        const brand = styles.getPropertyValue('--dsw-alias-brand-primary').trim() || '#3b82f6'
        ctx.fillStyle = bg
        ctx.fillRect(0, 0, w, height)

        const rectX = rect.x
        const rectY = rect.y
        const rectW = rect.w
        const rectH = rect.h
        const scale = view.scale
        const tx = w / 2 - (rectX + rectW / 2) * scale + view.panX
        const ty = height / 2 - (rectY + rectH / 2) * scale + view.panY
        const drawSource = () => {
          ctx.save()
          ctx.translate(transform.center.x, transform.center.y)
          ctx.rotate(transform.angle * Math.PI / 180)
          ctx.scale(transform.scale, transform.scale)
          ctx.drawImage(source.img, -source.width / 2, -source.height / 2, source.width, source.height)
          ctx.restore()
        }

        ctx.save()
        ctx.translate(tx, ty)
        ctx.scale(scale, scale)
        drawSource()
        const visibleLeft = -tx / scale
        const visibleTop = -ty / scale
        ctx.fillStyle = 'rgba(0, 0, 0, 0.55)'
        ctx.fillRect(visibleLeft, visibleTop, w / scale, height / scale)

        ctx.save()
        ctx.beginPath()
        ctx.rect(rectX, rectY, rectW, rectH)
        ctx.clip()
        ctx.fillStyle = '#ff0000'
        ctx.fillRect(rectX, rectY, rectW, rectH)
        drawSource()
        const outW = outSize.w
        const outH = outSize.h
        const sx = rectW / outW
        const sy = rectH / outH
        const sw = (outW - (sliceX - 1) * sliceXGap) / sliceX
        const sh = (outH - (sliceY - 1) * sliceYGap) / sliceY
        if (outW > 0 && outH > 0 && sw > 0 && sh > 0) {
          ctx.fillStyle = 'rgba(0, 0, 0, 0.84)'
          if (sliceX > 1 && sliceXGap > 0) {
            const step = sw + sliceXGap
            for (let i = 0; i < sliceX - 1; i += 1) {
              const left = step * (i + 1) - sliceXGap
              ctx.fillRect(rectX + left * sx, rectY, sliceXGap * sx, rectH)
            }
          }
          if (sliceY > 1 && sliceYGap > 0) {
            const step = sh + sliceYGap
            for (let i = 0; i < sliceY - 1; i += 1) {
              const top = step * (i + 1) - sliceYGap
              ctx.fillRect(rectX, rectY + top * sy, rectW, sliceYGap * sy)
            }
          }
          ctx.strokeStyle = '#384aff'
          ctx.lineWidth = 1 / scale
          ctx.beginPath()
          const xStep = sw + sliceXGap
          for (let i = 0; i < sliceX; i += 1) {
            for (const offset of [xStep * i, xStep * i + sw]) {
              const x = rectX + offset * sx
              ctx.moveTo(x, rectY)
              ctx.lineTo(x, rectY + rectH)
            }
          }
          const yStep = sh + sliceYGap
          for (let i = 0; i < sliceY; i += 1) {
            for (const offset of [yStep * i, yStep * i + sh]) {
              const y = rectY + offset * sy
              ctx.moveTo(rectX, y)
              ctx.lineTo(rectX + rectW, y)
            }
          }
          ctx.stroke()
        }
        ctx.restore()
        ctx.strokeStyle = 'rgba(245, 245, 248, 0.96)'
        ctx.lineWidth = 1 / scale
        ctx.strokeRect(rectX, rectY, rectW, rectH)
        ctx.restore()

        ctx.fillStyle = '#ffffff'
        ctx.strokeStyle = brand
        ctx.lineWidth = 2
        for (const point of handlePoints()) {
          ctx.fillRect(point.x - 5, point.y - 5, 10, 10)
          ctx.strokeRect(point.x - 5, point.y - 5, 10, 10)
        }
      }, [source, transform, rect, outSize, view, canvasSize, sliceX, sliceXGap, sliceY, sliceYGap])

      useEffect(() => {
        const el = canvasRef.current
        if (!el || !source) return undefined
        const onWheel = (event) => {
          event.preventDefault()
          const bounds = el.getBoundingClientRect()
          const mouse = { x: event.clientX - bounds.left, y: event.clientY - bounds.top }
          const vt = viewTransform()
          const scene = { x: (mouse.x - vt.tx) / vt.scale, y: (mouse.y - vt.ty) / vt.scale }
          setView((prev) => {
            const nextScale = clamp(prev.scale * (event.deltaY < 0 ? 1.1 : 1 / 1.1), 0.01, 60)
            const centerX = rect.x + rect.w / 2
            const centerY = rect.y + rect.h / 2
            return {
              scale: nextScale,
              panX: mouse.x - canvasSize.w / 2 - (scene.x - centerX) * nextScale,
              panY: mouse.y - canvasSize.h / 2 - (scene.y - centerY) * nextScale,
            }
          })
        }
        el.addEventListener('wheel', onWheel, { passive: false })
        return () => el.removeEventListener('wheel', onWheel)
      }, [source, rect, canvasSize, view])

      const pointerPoint = (event) => {
        const canvas = canvasRef.current
        const bounds = canvas.getBoundingClientRect()
        return { x: event.clientX - bounds.left, y: event.clientY - bounds.top }
      }
      const onPointerDown = (event) => {
        if (!source || !canvasRef.current) return
        const canvas = canvasRef.current
        const point = pointerPoint(event)
        if (event.button === 2) {
          event.preventDefault()
          panRef.current = { pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, panX: view.panX, panY: view.panY }
          try { canvas.setPointerCapture(event.pointerId) } catch { /* ignore */ }
          return
        }
        if (event.button !== 0) return
        const hit = handlePoints().find((candidate) => Math.hypot(candidate.x - point.x, candidate.y - point.y) <= 10)
        if (hit) {
          event.preventDefault()
          try { canvas.setPointerCapture(event.pointerId) } catch { /* ignore */ }
          if (hit.kind === 'corner') {
            const corners = cornerPoints()
            const anchor = corners[(hit.index + 2) % 4]
            const scene = canvasToScene(point)
            dragRef.current = {
              mode: 'corner', anchor, startScale: transform.scale, startCenter: { ...transform.center },
              startDist: Math.max(1e-6, Math.hypot(anchor.x - scene.x, anchor.y - scene.y)),
            }
          } else {
            const centerCanvas = sceneToCanvas(transform.center)
            dragRef.current = {
              mode: 'rotate', startAngle: transform.angle,
              startMouseAngle: Math.atan2(point.y - centerCanvas.y, point.x - centerCanvas.x) * 180 / Math.PI,
            }
          }
          return
        }
        const scene = canvasToScene(point)
        if (pointInImage(scene)) {
          event.preventDefault()
          try { canvas.setPointerCapture(event.pointerId) } catch { /* ignore */ }
          dragRef.current = { mode: 'move', startPoint: point, startCenter: { ...transform.center } }
        }
      }
      const onPointerMove = (event) => {
        if (panRef.current) {
          const pan = panRef.current
          setView((prev) => ({ ...prev, panX: pan.panX + (event.clientX - pan.startX), panY: pan.panY + (event.clientY - pan.startY) }))
          return
        }
        const drag = dragRef.current
        if (!drag) return
        const point = pointerPoint(event)
        const scene = canvasToScene(point)
        if (drag.mode === 'corner') {
          const ratio = Math.max(0.02, Math.hypot(drag.anchor.x - scene.x, drag.anchor.y - scene.y) / drag.startDist)
          const nextScale = drag.startScale * ratio
          const nextCenter = {
            x: drag.anchor.x + (drag.startCenter.x - drag.anchor.x) * ratio,
            y: drag.anchor.y + (drag.startCenter.y - drag.anchor.y) * ratio,
          }
          setTransform((prev) => ({ ...prev, scale: nextScale, center: nextCenter }))
          setScaleInput(String(Math.round(nextScale * 10000) / 100))
          setCenterXInput(String(Math.round(nextCenter.x * 100) / 100))
          setCenterYInput(String(Math.round(nextCenter.y * 100) / 100))
        } else if (drag.mode === 'rotate') {
          const centerCanvas = sceneToCanvas(transform.center)
          const angle = Math.atan2(point.y - centerCanvas.y, point.x - centerCanvas.x) * 180 / Math.PI
          const nextAngle = drag.startAngle + (angle - drag.startMouseAngle)
          setTransform((prev) => ({ ...prev, angle: nextAngle }))
          setAngleInput(String(Math.round(nextAngle * 100) / 100))
        } else if (drag.mode === 'move') {
          const nextCenter = {
            x: drag.startCenter.x + (point.x - drag.startPoint.x) / view.scale,
            y: drag.startCenter.y + (point.y - drag.startPoint.y) / view.scale,
          }
          setTransform((prev) => ({ ...prev, center: nextCenter }))
          setCenterXInput(String(Math.round(nextCenter.x * 100) / 100))
          setCenterYInput(String(Math.round(nextCenter.y * 100) / 100))
        }
      }
      const onPointerUp = (event) => {
        dragRef.current = null
        panRef.current = null
        try { canvasRef.current.releasePointerCapture(event.pointerId) } catch { /* ignore */ }
      }

      const chooseOutputDir = async () => {
        try {
          const picked = await onPickDirectory()
          if (picked) setOutDir(picked)
        } catch (error) {
          setFormError(error.message || String(error))
        }
      }

      const validateAndStart = async (force) => {
        setFormError('')
        const w = parseStrictInt(widthInput)
        const hh = parseStrictInt(heightInput)
        if (!(w > 0) || !(hh > 0)) { setFormError(tr('分辨率请输入正整数。')); return }
        const xc = parseStrictInt(xCountInput)
        const xg = parseStrictInt(xGapInput)
        const yc = parseStrictInt(yCountInput)
        const yg = parseStrictInt(yGapInput)
        if (!(xc >= 1) || !(yc >= 1) || !(xg >= 0) || !(yg >= 0)) { setFormError(tr('切片数量需 ≥1，间隔需 ≥0。')); return }
        if ((w - (xc - 1) * xg) / xc < 1 || (hh - (yc - 1) * yg) / yc < 1) {
          setFormError(tr('切片间隔过大，单张尺寸不足 1px，请减小间隔或数量。'))
          return
        }
        const dir = outDir.trim()
        if (!dir) { setFormError(tr('请选择输出文件夹。')); return }
        const name = stem.trim()
        if (!name) { setFormError(tr('请输入文件名。')); return }
        if (/[\\/:*?"<>|]/.test(name)) { setFormError(tr('文件名不能包含 \\ / : * ? " < > | 字符。')); return }
        const maxText = maxSize.trim()
        if (maxText && (!Number.isFinite(Number(maxText)) || Number(maxText) <= 0)) { setFormError(tr('文件大小请输入正数（MB）。')); return }
        if (!covered && !force) { setPendingExport(true); return }
        setPendingExport(false)
        const payload = {
          folder, file: item.name, outputDir: dir, outputStem: name, format,
          width: w, height: hh, xCount: xc, xGap: xg, yCount: yc, yGap: yg,
          maxSizeMB: maxText || undefined,
          center: transform.center, scale: transform.scale, angle: transform.angle, rect,
        }
        const started = await onStart(payload, { format, maxMB: maxText, outputDir: dir })
        if (started) onClose()
      }

      const body = h('div', { className: 'pc-single-body' },
        h('div', { className: 'pc-single-preview', ref: previewRef },
          source && phase === 'ready' ? h('canvas', {
            ref: canvasRef, className: 'pc-edit-canvas', 'aria-label': tr('单张图片调整导出'), tabIndex: 0,
            onPointerDown, onPointerMove, onPointerUp, onPointerCancel: onPointerUp,
            onContextMenu: (event) => event.preventDefault(),
          }) : null,
          phase !== 'ready' ? h('div', { className: 'pc-single-loading' },
            phase === 'error' ? icon('warning', 22) : h('span', { className: 'pc-tile-loading' }),
            h('span', null, phase === 'error' ? loadError : tr('正在加载完整图片…'))) : null,
          source && phase === 'ready' ? h('div', { className: 'pc-edit-hint' }, tr('拖动四角锚点：缩放 / 拖动四边中点：旋转 / 左键拖动：移动图片 / 滚轮：缩放查看 / 右键拖动：移动查看范围')) : null),
        source && phase === 'ready' ? h('div', { className: 'pc-single-editor' },
          h('div', { className: 'pc-section' },
            h('div', { className: 'pc-section-title' }, tr('变换')),
            h('div', { className: 'pc-row' },
              h('label', { className: 'pc-label' }, tr('缩放 (%)'), h('input', { className: 'pc-input pc-num', value: scaleInput, inputMode: 'decimal', 'aria-label': tr('缩放 (%)'), onChange: (event) => onScaleInput(event.target.value) })),
              h('label', { className: 'pc-label' }, tr('旋转 (°)'), h('input', { className: 'pc-input pc-num', value: angleInput, inputMode: 'decimal', 'aria-label': tr('旋转 (°)'), onChange: (event) => onAngleInput(event.target.value) }))),
            h('div', { className: 'pc-row' },
              h('label', { className: 'pc-label' }, tr('中心 X'), h('input', { className: 'pc-input pc-num wide', value: centerXInput, inputMode: 'decimal', 'aria-label': tr('中心 X'), onChange: (event) => onCenterXInput(event.target.value) })),
              h('label', { className: 'pc-label' }, tr('中心 Y'), h('input', { className: 'pc-input pc-num wide', value: centerYInput, inputMode: 'decimal', 'aria-label': tr('中心 Y'), onChange: (event) => onCenterYInput(event.target.value) }))),
            h('div', { className: 'pc-hint' }, tr('可直接输入缩放、旋转和中心坐标，与拖动预览等效。'))),
          h('div', { className: 'pc-section' },
            h('div', { className: 'pc-section-title' }, tr('分辨率')),
            h('div', { className: 'pc-row' },
              h('label', { className: 'pc-label' }, tr('宽'), h('input', { className: 'pc-input pc-num', value: widthInput, inputMode: 'numeric', 'aria-label': tr('宽'), onChange: (event) => onWidthInput(event.target.value) })),
              h('label', { className: 'pc-checkbox' },
                h('input', { type: 'checkbox', checked: lockAspect, onChange: (event) => onLockChange(event.target.checked) }), tr('等比')),
              h('label', { className: 'pc-label' }, tr('高'), h('input', { className: 'pc-input pc-num', value: heightInput, inputMode: 'numeric', 'aria-label': tr('高'), onChange: (event) => onHeightInput(event.target.value) }))),
            h('div', { className: 'pc-hint' }, tr('取消等比后可分别设置宽高，导出区域会同步改变长宽比。'))),
          h('div', { className: 'pc-section' },
            h('div', { className: 'pc-section-title' }, tr('切片')),
            h('div', { className: 'pc-row' },
              h('label', { className: 'pc-label' }, tr('X 数量'), h('input', { className: 'pc-input pc-num', value: xCountInput, inputMode: 'numeric', 'aria-label': tr('X 数量'), onChange: (event) => { setXCountInput(event.target.value); setPendingExport(false) } })),
              h('label', { className: 'pc-label' }, tr('X 间隔'), h('input', { className: 'pc-input pc-num', value: xGapInput, inputMode: 'numeric', 'aria-label': tr('X 间隔'), onChange: (event) => { setXGapInput(event.target.value); setPendingExport(false) } }))),
            h('div', { className: 'pc-row' },
              h('label', { className: 'pc-label' }, tr('Y 数量'), h('input', { className: 'pc-input pc-num', value: yCountInput, inputMode: 'numeric', 'aria-label': tr('Y 数量'), onChange: (event) => { setYCountInput(event.target.value); setPendingExport(false) } })),
              h('label', { className: 'pc-label' }, tr('Y 间隔'), h('input', { className: 'pc-input pc-num', value: yGapInput, inputMode: 'numeric', 'aria-label': tr('Y 间隔'), onChange: (event) => { setYGapInput(event.target.value); setPendingExport(false) } }))),
            h('div', { className: 'pc-hint' }, tr('数量 ≥ 1，间隔 ≥ 0（单位 px）；默认 1×1 即不切分。'))),
          h('div', { className: 'pc-section' },
            h('div', { className: 'pc-section-title' }, tr('目标格式')),
            h('div', { className: 'pc-row' },
              h('label', { className: 'pc-checkbox' }, h('input', { type: 'radio', name: 'pc-single-format', checked: format === 'jpg', onChange: () => setFormat('jpg') }), 'JPG'),
              h('label', { className: 'pc-checkbox' }, h('input', { type: 'radio', name: 'pc-single-format', checked: format === 'png', onChange: () => setFormat('png') }), 'PNG'))),
          h('div', { className: 'pc-section' },
            h('div', { className: 'pc-section-title' }, tr('文件大小')),
            h('label', { className: 'pc-row pc-label' }, tr('不超过'), h('input', { className: 'pc-input pc-num wide', value: maxSize, inputMode: 'decimal', placeholder: tr('留空则按最高品质导出'), 'aria-label': tr('文件大小'), onChange: (event) => setMaxSize(event.target.value) }), 'MB'),
            h('div', { className: 'pc-hint' }, tr('JPG 通过品质控制体积；PNG 无损，忽略该限制。'))),
          h('div', { className: 'pc-section' },
            h('div', { className: 'pc-section-title' }, tr('输出文件')),
            h('div', { className: 'pc-row' },
              h('input', { className: 'pc-input', style: { flex: '1 1 150px' }, value: outDir, 'aria-label': tr('文件夹'), onChange: (event) => setOutDir(event.target.value) }),
              h('button', { type: 'button', className: 'pc-btn small', onClick: chooseOutputDir }, icon('folder', 14), tr('选择文件夹…'))),
            h('label', { className: 'pc-row pc-label' }, tr('文件名'), h('input', {
              className: 'pc-input', style: { flex: '1 1 120px' }, value: stem, placeholder: tr('文件名（不含后缀）'), 'aria-label': tr('文件名（不含后缀）'),
              onChange: (event) => { stemEditedRef.current = true; setStem(event.target.value); setPendingExport(false) },
            }), h('span', { className: 'pc-hint' }, suffix)),
            h('div', { className: 'pc-hint' }, tr('同名文件自动追加序号；切片时会在输出文件夹下新建以原图命名的子文件夹。'))),
          h('div', {
            className: 'pc-coverage-status ' + (covered ? 'is-covered' : 'is-uncovered'),
            role: 'status', 'aria-live': 'polite',
          }, icon(covered ? 'check' : 'warning', 14), tr(covered ? '原图已覆盖导出图' : '原图未完全覆盖导出图')),
          formError ? h('div', { className: 'pc-error', role: 'alert' }, formError) : null) : null)

      const closeMain = () => { if (pendingExport) setPendingExport(false); else onClose() }
      return h(React.Fragment, null,
        h(Modal, {
          title: tr('单张图片调整导出') + ' — ' + item.name,
          onClose: closeMain, width: 1240, className: 'pc-single-modal', bodyClassName: '', suspended: pendingExport,
          footer: h(React.Fragment, null,
            h('button', { type: 'button', className: 'pc-btn primary', disabled: !source || phase !== 'ready', onClick: () => validateAndStart(false) }, tr('开始导出')),
            h('button', { type: 'button', className: 'pc-btn', disabled: !source || phase !== 'ready', onClick: resetAll }, tr('还原为初始')),
            h('button', { type: 'button', className: 'pc-btn', onClick: onClose }, tr('取消'))),
        }, body),
        pendingExport ? h(Modal, {
          title: tr('原图未完全覆盖导出图'), onClose: () => setPendingExport(false), width: 480,
          footer: h(React.Fragment, null,
            h('button', { type: 'button', className: 'pc-btn', onClick: () => setPendingExport(false) }, tr('取消')),
            h('button', { type: 'button', className: 'pc-btn primary', onClick: () => { setPendingExport(false); void validateAndStart(true) } }, tr('仍然导出'))),
        }, h('div', { className: 'pc-form' },
          h('div', null, tr('原图未完全覆盖导出图。是否仍要导出？')),
          h('div', { className: 'pc-hint' }, format === 'png' ? tr('未覆盖区域将显示为透明底色。') : tr('未覆盖区域将以白色填充。')))) : null)
    }

    function SettingsDialog({ prefs, status, onClose, onSave, onRefreshStatus }) {
      const [previewEdge, setPreviewEdge] = useState(String(prefs.previewEdge || 1280))
      const [previewWorkers, setPreviewWorkers] = useState(String(prefs.previewWorkers || 4))
      const [hqWorkers, setHqWorkers] = useState(String(prefs.hqWorkers || 2))
      const [cacheSize, setCacheSize] = useState(String(prefs.previewCacheSize || 80))
      const [loadAll, setLoadAll] = useState(prefs.loadAllThumbnails === true)
      const [imageSort, setImageSort] = useState(() => normalizeImageSort(prefs.imageSort))
      const [imageFormats, setImageFormats] = useState(() => normalizeImageFormats(prefs.imageFormats))
      const [format, setFormat] = useState(prefs.exportFormat === 'png' ? 'png' : 'jpg')
      const [maxMB, setMaxMB] = useState(prefs.exportMaxMB || '')
      const [longEdge, setLongEdge] = useState(prefs.exportLongEdge || '')
      const [aiBatchSizeText, setAiBatchSizeText] = useState(String(prefs.aiBatchSize || AI_DEFAULT_BATCH_SIZE))
      const [tierInputs, setTierInputs] = useState(() => {
        const normalized = normalizeGroupingTiers(prefs.groupingTiers)
        return Object.fromEntries(GROUPING_TIER_IDS.map((id) => [id, {
          dThreshold: String(normalized[id].dThreshold),
          aThreshold: String(normalized[id].aThreshold),
          aspectPercent: groupingAspectText(normalized[id].aspectTolerance),
          correlationThreshold: String(normalized[id].correlationThreshold),
        }]))
      })
      const [faceInputs, setFaceInputs] = useState(() => {
        const normalized = normalizeFaceGrouping(prefs.faceGrouping)
        return {
          faceThreshold: String(normalized.faceThreshold), faceDetScore: String(normalized.faceDetScore),
          minFaceSize: String(normalized.minFaceSize), bodyEnabled: normalized.bodyEnabled,
          bodyReidThreshold: String(normalized.bodyReidThreshold), bodyDetScore: String(normalized.bodyDetScore),
          continuityEnabled: normalized.continuityEnabled, continuityMaxGap: String(normalized.continuityMaxGap),
          continuityThreshold: String(normalized.continuityThreshold),
        }
      })
      const [refreshing, setRefreshing] = useState(false)
      const [error, setError] = useState('')
      const python = status && status.python ? status.python : null
      const rawOk = python && python.rawpy
      const updateTierInput = (id, field, value) => {
        setTierInputs((prev) => ({ ...prev, [id]: { ...prev[id], [field]: value } }))
      }
      const updateFaceInput = (field, value) => setFaceInputs((prev) => ({ ...prev, [field]: value }))
      const faceField = (key, label, help, min, max, step, integer = false) => h('label', {
        className: 'pc-field', title: tr(help),
      },
      h('span', { className: 'pc-label' }, tr(label)),
      h('input', {
        className: 'pc-input', type: 'number', inputMode: integer ? 'numeric' : 'decimal', min, max, step,
        value: faceInputs[key], 'aria-label': tr(label), title: tr(help),
        onChange: (event) => updateFaceInput(key, event.target.value),
      }))
      const refresh = async () => {
        setRefreshing(true)
        try { await onRefreshStatus(true) } finally { setRefreshing(false) }
      }
      const save = () => {
        setError('')
        const edge = Number(previewEdge)
        const previewThreads = Number(previewWorkers)
        const hqThreads = Number(hqWorkers)
        const cacheCount = Number(cacheSize)
        if (!Number.isInteger(previewThreads) || previewThreads < 1 || previewThreads > 8) { setError(tr('预览并行数需为 1–8 的整数。')); return }
        if (!Number.isInteger(hqThreads) || hqThreads < 1 || hqThreads > 4) { setError(tr('完整画质并行数需为 1–4 的整数。')); return }
        if (!Number.isInteger(cacheCount) || cacheCount < 8 || cacheCount > 2000) { setError(tr('缩略图缓存数量需为 8–2000 的整数。')); return }
        if (maxMB.trim() && (!Number.isFinite(Number(maxMB)) || Number(maxMB) <= 0)) { setError(tr('文件大小请输入正数（MB）。')); return }
        if (longEdge.trim() && (!/^\d+$/.test(longEdge.trim()) || Number(longEdge) < 1)) { setError(tr('请输入正整数。')); return }
        const aiBatchSize = Number(aiBatchSizeText.trim())
        if (!/^\d+$/.test(aiBatchSizeText.trim()) || !Number.isInteger(aiBatchSize) || aiBatchSize < 1 || aiBatchSize > AI_MAX_BATCH_SIZE) {
          setError(tr('单次对比的图片数量必须为 1–600 的整数。')); return
        }
        const groupingTiers = {}
        for (const meta of GROUPING_TIER_META) {
          const row = tierInputs[meta.id]
          const dText = row.dThreshold.trim()
          const aText = row.aThreshold.trim()
          const aspectText = row.aspectPercent.trim()
          const correlationText = row.correlationThreshold.trim()
          const dHash = Number(dText)
          const aHash = Number(aText)
          const aspectPercent = Number(aspectText)
          const correlation = Number(correlationText)
          if (!/^\d+$/.test(dText) || !Number.isInteger(dHash) || dHash < 0 || dHash > 64
            || !/^\d+$/.test(aText) || !Number.isInteger(aHash) || aHash < 0 || aHash > 64) {
            setError(tr('每个档位的 dHash、aHash 阈值必须为 0–64 的整数。')); return
          }
          if (!aspectText || !Number.isFinite(aspectPercent) || aspectPercent < 0 || aspectPercent > 100) {
            setError(tr('每个档位的宽高比容差必须为 0–100 的百分数。')); return
          }
          if (!correlationText || !Number.isFinite(correlation) || correlation < 0 || correlation > 1) {
            setError(tr('每个档位的相关系数下限必须为 0–1 的数值。')); return
          }
          groupingTiers[meta.id] = {
            dThreshold: dHash,
            aThreshold: aHash,
            aspectTolerance: Number((aspectPercent / 100).toFixed(6)),
            correlationThreshold: Number(correlation.toFixed(4)),
          }
        }
        const faceRatio = (key) => {
          const text = String(faceInputs[key]).trim()
          const value = Number(text)
          return text && Number.isFinite(value) && value >= 0 && value <= 1 ? value : NaN
        }
        const faceGrouping = {
          faceThreshold: faceRatio('faceThreshold'), faceDetScore: faceRatio('faceDetScore'),
          minFaceSize: Number(faceInputs.minFaceSize), bodyEnabled: faceInputs.bodyEnabled === true,
          bodyReidThreshold: faceRatio('bodyReidThreshold'), bodyDetScore: faceRatio('bodyDetScore'),
          continuityEnabled: faceInputs.continuityEnabled === true, continuityMaxGap: Number(faceInputs.continuityMaxGap),
          continuityThreshold: faceRatio('continuityThreshold'),
        }
        if ([faceGrouping.faceThreshold, faceGrouping.faceDetScore, faceGrouping.bodyReidThreshold,
          faceGrouping.bodyDetScore, faceGrouping.continuityThreshold].some((value) => Number.isNaN(value))) {
          setError(tr('ArcFace 与人体 ReID 的相似度阈值、置信度和连续补全外观阈值必须为 0–1 的数值。')); return
        }
        if (!/^\d+$/.test(String(faceInputs.minFaceSize).trim()) || !Number.isInteger(faceGrouping.minFaceSize)
          || faceGrouping.minFaceSize < 8 || faceGrouping.minFaceSize > 1024) {
          setError(tr('最小人脸尺寸必须为 8–1024 的整数。')); return
        }
        if (!/^\d+$/.test(String(faceInputs.continuityMaxGap).trim()) || !Number.isInteger(faceGrouping.continuityMaxGap)
          || faceGrouping.continuityMaxGap < 1 || faceGrouping.continuityMaxGap > 100) {
          setError(tr('连续拍摄最大间隔必须为 1–100 的整数。')); return
        }
        const selectedImageFormats = IMAGE_FORMAT_OPTIONS.map((option) => option.id).filter((id) => imageFormats[id] === true)
        if (selectedImageFormats.length === 0) { setError(tr('至少选择一种图片格式。')); return }
        onSave({
          previewEdge: [512, 768, 1024, 1280].includes(edge) ? edge : 1280,
          previewWorkers: previewThreads, hqWorkers: hqThreads,
          previewCacheSize: cacheCount, loadAllThumbnails: loadAll,
          imageSort: normalizeImageSort(imageSort),
          imageFormats: Object.fromEntries(IMAGE_FORMAT_OPTIONS.map((option) => [option.id, selectedImageFormats.includes(option.id)])),
          exportFormat: format, exportMaxMB: maxMB.trim(), exportLongEdge: longEdge.trim(),
          groupingTiers, aiBatchSize, faceGrouping,
        })
      }
      return h(Modal, {
        title: tr('设置'), onClose, width: 600,
        footer: h(React.Fragment, null,
          h('button', { type: 'button', className: 'pc-btn', onClick: onClose }, tr('取消')),
          h('button', { type: 'button', className: 'pc-btn primary', onClick: save }, tr('保存设置'))),
      },
      h('div', { className: 'pc-form' },
        h('label', { className: 'pc-field' },
          h('span', { className: 'pc-label' }, tr('图片排序方式')),
          h('select', { className: 'pc-select', value: imageSort, onChange: (event) => setImageSort(event.target.value), 'aria-label': tr('图片排序方式') },
            IMAGE_SORT_OPTIONS.map((option) => h('option', { key: option.id, value: option.id }, tr(option.label)))),
          h('div', { className: 'pc-hint' }, tr('文件名按 A→Z；EXIF 时间和文件更改时间按从旧到新；文件大小按从小到大排序。') + ' ' + tr('按EXIF时间排序时，优先读取 DateTimeOriginal，其次 DateTimeDigitized 和 DateTime；没有可用 EXIF 时回退到文件更改时间。'))),
        h('div', { className: 'pc-field' },
          h('span', { className: 'pc-label' }, tr('文件格式')),
          h('div', { className: 'pc-row' },
            IMAGE_FORMAT_OPTIONS.map((option) => h('label', { className: 'pc-checkbox', key: option.id },
              h('input', {
                type: 'checkbox', checked: imageFormats[option.id] === true, 'aria-label': tr(option.label),
                onChange: (event) => setImageFormats((prev) => ({ ...prev, [option.id]: event.target.checked })),
              }),
              tr(option.label)))),
          h('div', { className: 'pc-hint' }, tr('选择打开文件夹后显示的图片格式；至少保留一种。其他包括 BMP、GIF、TIFF、WebP。'))),
        h('label', { className: 'pc-field' },
          h('span', { className: 'pc-label' }, tr('缩略图最长边')),
          h('select', { className: 'pc-select', value: previewEdge, onChange: (event) => setPreviewEdge(event.target.value), 'aria-label': tr('缩略图最长边') },
            [512, 768, 1024, 1280].map((edge) => h('option', { key: edge, value: String(edge) }, edge + ' px'))),
          h('div', { className: 'pc-hint' }, tr('缩略图按此尺寸降采样加载；越大越清晰，也更占内存。'))),
        h('div', { className: 'pc-row' },
          h('label', { className: 'pc-field', style: { flex: '1 1 130px' } },
            h('span', { className: 'pc-label' }, tr('预览并行数')),
            h('input', { className: 'pc-input', value: previewWorkers, inputMode: 'numeric', min: 1, max: 8, 'aria-label': tr('预览并行数'), onChange: (event) => setPreviewWorkers(event.target.value) })),
          h('label', { className: 'pc-field', style: { flex: '1 1 130px' } },
            h('span', { className: 'pc-label' }, tr('完整画质并行数')),
            h('input', { className: 'pc-input', value: hqWorkers, inputMode: 'numeric', min: 1, max: 4, 'aria-label': tr('完整画质并行数'), onChange: (event) => setHqWorkers(event.target.value) })),
          h('label', { className: 'pc-field', style: { flex: '1 1 140px' } },
            h('span', { className: 'pc-label' }, tr('缩略图缓存数量')),
            h('input', { className: 'pc-input', value: cacheSize, inputMode: 'numeric', min: 8, max: 2000, 'aria-label': tr('缩略图缓存数量'), onChange: (event) => setCacheSize(event.target.value) }))),
        h('div', { className: 'pc-hint' }, tr('网格缩略图默认 4 个并行、完整画质默认 2 个并行；数值越大越快，占用的内存也越多。')),
        h('label', { className: 'pc-field' },
          h('span', { className: 'pc-row' },
            h('label', { className: 'pc-checkbox' },
              h('input', { type: 'checkbox', checked: loadAll, onChange: (event) => setLoadAll(event.target.checked) }),
              tr('打开文件夹后加载全部缩略图'))),
          h('div', { className: 'pc-hint' }, tr('适合小文件夹或希望滚动时不再解码的场景；会保留全部缩略图到内存。')),
          h('div', { className: 'pc-hint' }, tr('默认缩略图缓存数量；超出后优先淘汰离可视区域最远的缩略图。') + ' ' + tr('完整画质缓存最多保留 3 张。'))),
        h('div', { className: 'pc-section' },
          h('div', { className: 'pc-section-title' }, tr('自动选片')),
          h('label', { className: 'pc-field', style: { maxWidth: '240px' } },
            h('span', { className: 'pc-label' }, tr('单次对比的图片数量')),
            h('input', {
              className: 'pc-input', type: 'number', inputMode: 'numeric', min: 1, max: AI_MAX_BATCH_SIZE, step: 1,
              value: aiBatchSizeText, 'aria-label': tr('单次对比的图片数量'),
              onChange: (event) => setAiBatchSizeText(event.target.value),
            })),
          h('div', { className: 'pc-hint' }, tr('自动选片会直接使用这里的“单次对比的图片数量”，该设置只在全局设置中显示和修改。'))),
        h('div', { className: 'pc-row' },
          h('label', { className: 'pc-field', style: { flex: '1 1 140px' } },
            h('span', { className: 'pc-label' }, tr('默认导出格式')),
            h('select', { className: 'pc-select', value: format, onChange: (event) => setFormat(event.target.value), 'aria-label': tr('默认导出格式') },
              h('option', { value: 'jpg' }, 'JPG'), h('option', { value: 'png' }, 'PNG'))),
          h('label', { className: 'pc-field', style: { flex: '1 1 150px' } },
            h('span', { className: 'pc-label' }, tr('默认文件大小上限（MB）')),
            h('input', { className: 'pc-input', value: maxMB, inputMode: 'decimal', onChange: (event) => setMaxMB(event.target.value), placeholder: tr('留空表示按最高品质导出'), 'aria-label': tr('默认文件大小上限（MB）') })),
          h('label', { className: 'pc-field', style: { flex: '1 1 150px' } },
            h('span', { className: 'pc-label' }, tr('默认长边像素（批量导出）')),
            h('input', { className: 'pc-input', value: longEdge, inputMode: 'numeric', onChange: (event) => setLongEdge(event.target.value), placeholder: tr('留空表示不调整分辨率。'), 'aria-label': tr('默认长边像素（批量导出）') }))),
        h('div', { className: 'pc-section' },
          h('div', { className: 'pc-section-title' }, tr('相似图片分组档位')),
          h('div', { className: 'pc-hint' }, tr('严格档最严格，宽松档最宽松；dHash/aHash 阈值越大、宽高比容差越大、相关系数下限越低，越容易分到同组。')),
          h('div', { className: 'pc-tier-settings' },
            GROUPING_TIER_META.map((meta) => h('div', { className: 'pc-tier-setting', key: meta.id },
              h('div', { className: 'pc-tier-setting-title' }, tr(meta.label)),
              h('div', { className: 'pc-tier-fields' },
                h('label', { className: 'pc-field', title: tr(GROUPING_PARAM_HELP.dThreshold) },
                  h('span', { className: 'pc-label' }, tr('dHash 阈值')),
                  h('input', {
                    className: 'pc-input', type: 'number', inputMode: 'numeric', min: 0, max: 64, step: 1,
                    value: tierInputs[meta.id].dThreshold, 'aria-label': tr(meta.label) + ' ' + tr('dHash 阈值'),
                    title: tr(GROUPING_PARAM_HELP.dThreshold),
                    onChange: (event) => updateTierInput(meta.id, 'dThreshold', event.target.value),
                  })),
                h('label', { className: 'pc-field', title: tr(GROUPING_PARAM_HELP.aThreshold) },
                  h('span', { className: 'pc-label' }, tr('aHash 阈值')),
                  h('input', {
                    className: 'pc-input', type: 'number', inputMode: 'numeric', min: 0, max: 64, step: 1,
                    value: tierInputs[meta.id].aThreshold, 'aria-label': tr(meta.label) + ' ' + tr('aHash 阈值'),
                    title: tr(GROUPING_PARAM_HELP.aThreshold),
                    onChange: (event) => updateTierInput(meta.id, 'aThreshold', event.target.value),
                  })),
                h('label', { className: 'pc-field', title: tr(GROUPING_PARAM_HELP.aspectTolerance) },
                  h('span', { className: 'pc-label' }, tr('宽高比容差 (%)')),
                  h('input', {
                    className: 'pc-input', type: 'number', inputMode: 'decimal', min: 0, max: 100, step: 0.1,
                    value: tierInputs[meta.id].aspectPercent, 'aria-label': tr(meta.label) + ' ' + tr('宽高比容差 (%)'),
                    title: tr(GROUPING_PARAM_HELP.aspectTolerance),
                    onChange: (event) => updateTierInput(meta.id, 'aspectPercent', event.target.value),
                  })),
                h('label', { className: 'pc-field', title: tr(GROUPING_PARAM_HELP.correlationThreshold) },
                  h('span', { className: 'pc-label' }, tr('相关系数下限')),
                  h('input', {
                    className: 'pc-input', type: 'number', inputMode: 'decimal', min: 0, max: 1, step: 0.01,
                    value: tierInputs[meta.id].correlationThreshold, 'aria-label': tr(meta.label) + ' ' + tr('相关系数下限'),
                    title: tr(GROUPING_PARAM_HELP.correlationThreshold),
                    onChange: (event) => updateTierInput(meta.id, 'correlationThreshold', event.target.value),
                  })))))),
          h('div', { className: 'pc-hint' }, tr('数值调整后，下次点击“重新分组”时生效。'))),
        h('div', { className: 'pc-section' },
          h('div', { className: 'pc-section-title' }, tr('ArcFace 人脸识别')),
          h('div', { className: 'pc-tier-fields pc-face-fields' },
            faceField('faceThreshold', 'ArcFace 人脸匹配阈值', FACE_PARAM_HELP.faceThreshold, 0, 1, 0.01),
            faceField('faceDetScore', 'ArcFace 人脸检测最低置信度', FACE_PARAM_HELP.faceDetScore, 0, 1, 0.01),
            faceField('minFaceSize', '最小人脸尺寸（像素）', FACE_PARAM_HELP.minFaceSize, 8, 1024, 1, true)),
          h('div', { className: 'pc-hint' }, tr('人物分组只在本机运行 ArcFace；人脸较小时可降低最小尺寸，误合并较多时可提高人脸匹配阈值。'))),
        h('div', { className: 'pc-section' },
          h('div', { className: 'pc-section-title' }, tr('人体 ReID 与连续拍摄补全')),
          h('label', { className: 'pc-checkbox' },
            h('input', { type: 'checkbox', checked: faceInputs.bodyEnabled, onChange: (event) => updateFaceInput('bodyEnabled', event.target.checked) }),
            tr('启用人体 ReID 辅助背影')),
          h('div', { className: 'pc-hint' }, tr('根据衣着与体态等人体外观，把无脸或背影照片关联到 ArcFace 已建立的人物。没有正脸锚点的背影会归入临时的背影人物组。')),
          h('div', { className: 'pc-tier-fields pc-face-fields' },
            faceField('bodyReidThreshold', '人体 ReID 匹配阈值', FACE_PARAM_HELP.bodyReidThreshold, 0, 1, 0.01),
            faceField('bodyDetScore', '人体检测最低置信度', FACE_PARAM_HELP.bodyDetScore, 0, 1, 0.01)),
          h('label', { className: 'pc-checkbox' },
            h('input', { type: 'checkbox', checked: faceInputs.continuityEnabled, onChange: (event) => updateFaceInput('continuityEnabled', event.target.checked) }),
            tr('启用连续拍摄补全')),
          h('div', { className: 'pc-hint' }, tr('同一人物在前后照片都通过 ArcFace 确认、且中间没有其他人脸冲突时，可用较低的外观阈值补全中间背影，并标记为“连续拍摄推断”。')),
          h('div', { className: 'pc-tier-fields pc-face-fields' },
            faceField('continuityMaxGap', '连续拍摄最大间隔（张）', FACE_PARAM_HELP.continuityMaxGap, 1, 100, 1, true),
            faceField('continuityThreshold', '连续补全人体外观阈值', FACE_PARAM_HELP.continuityThreshold, 0, 1, 0.01))),
        h('div', { className: 'pc-section' },
          h('div', { className: 'pc-section-title' }, tr('图像服务')),
          !status ? h('div', { className: 'pc-hint' }, tr('正在处理…')) : !status.ok ? h('div', { className: 'pc-error', role: 'alert' }, status.error || tr('未找到 Python 或 Pillow。请安装 Python 3.10+ 与 Pillow，或在插件配置里设置 pythonPath。')) : h(React.Fragment, null,
            h('div', { className: 'pc-row pc-label', style: { justifyContent: 'space-between' } }, h('span', null, tr('Python')), h('span', null, (python && python.python) || '?')),
            h('div', { className: 'pc-row pc-label', style: { justifyContent: 'space-between' } }, h('span', null, tr('Pillow')), h('span', null, (python && python.pillow) || tr('未安装'))),
            h('div', { className: 'pc-row pc-label', style: { justifyContent: 'space-between' } }, h('span', null, tr('RAW 解码（rawpy）')), h('span', null, rawOk || tr('未安装'))),
            h('div', { className: 'pc-hint', style: { marginTop: '6px' } }, rawOk ? tr('环境正常；缩略图、搬运与导出均可用。') : tr('RAW 解码不可用，普通图片仍可正常使用。'))),
          h('div', { className: 'pc-row', style: { marginTop: '8px' } },
            h('button', { type: 'button', className: 'pc-btn small', disabled: refreshing, onClick: refresh }, icon('refresh', 14), refreshing ? tr('正在处理…') : tr('重新检测环境')))),
        error ? h('div', { className: 'pc-error', role: 'alert' }, error) : null,
        h('div', { className: 'pc-hint' }, tr('插件偏好保存在浏览器本地，不影响全局 DSH 配置。'))))
    }

    function TargetFolderDialog({ operation, files, initial, sourceFolder, onClose, onStart, onPickDirectory }) {
      const [dir, setDir] = useState(initial || '')
      const [error, setError] = useState('')
      const [busy, setBusy] = useState(false)
      const title = tr(operation === 'move' ? '移动到指定文件夹' : '复制到指定文件夹')
      const choose = async () => {
        try { const picked = await onPickDirectory(); if (picked) setDir(picked) } catch (err) { setError(err.message || String(err)) }
      }
      const start = async () => {
        const target = dir.trim()
        if (!target) { setError(tr('请选择目标文件夹。')); return }
        if (samePathText(target, sourceFolder)) { setError(tr('目标文件夹不能与当前文件夹相同。')); return }
        setError('')
        setBusy(true)
        try {
          if (await onStart(target)) onClose()
        } finally { setBusy(false) }
      }
      return h(Modal, {
        title, onClose, width: 560,
        footer: h(React.Fragment, null,
          h('button', { type: 'button', className: 'pc-btn', onClick: onClose }, tr('取消')),
          h('button', { type: 'button', className: 'pc-btn primary', disabled: busy, onClick: start }, tr(operation === 'move' ? '移动' : '复制'))),
      },
      h('div', { className: 'pc-form' },
        h('div', { className: 'pc-hint' }, title + ' · ' + files.slice(0, 6).join('、') + (files.length > 6 ? ' …' : '')),
        h('label', { className: 'pc-field' },
          h('span', { className: 'pc-label' }, tr('目标文件夹')),
          h('div', { className: 'pc-row' },
            h('input', { className: 'pc-input', style: { flex: '1 1 230px' }, value: dir, autoFocus: true, 'aria-label': tr('目标文件夹'), onChange: (event) => setDir(event.target.value), onKeyDown: (event) => { if (event.key === 'Enter') { event.preventDefault(); void start() } } }),
            h('button', { type: 'button', className: 'pc-btn', onClick: choose }, icon('folder', 15), tr('选择文件夹…')))),
        h('div', { className: 'pc-hint' }, tr('输入或选择目标文件夹；不存在的文件夹会自动创建。同名文件会跳过，不覆盖。')),
        error ? h('div', { className: 'pc-error', role: 'alert' }, error) : null))
    }

    function RecycleConfirmDialog({ files, onClose, onConfirm }) {
      const [busy, setBusy] = useState(false)
      const confirm = async () => {
        setBusy(true)
        try { if (await onConfirm()) onClose() } finally { setBusy(false) }
      }
      return h(Modal, {
        title: tr('移入回收站'), onClose, width: 460,
        footer: h(React.Fragment, null,
          h('button', { type: 'button', className: 'pc-btn', onClick: onClose }, tr('取消')),
          h('button', { type: 'button', className: 'pc-btn danger', disabled: busy, onClick: confirm }, icon('trash', 15), tr('移入回收站'))),
      },
      h('div', { className: 'pc-form' },
        h('div', null, tr('确定将选中的 {count} 个文件移入系统回收站吗？', { count: files.length })),
        h('div', { className: 'pc-hint' }, tr('可在系统回收站中恢复；DSH 选片助手不会永久删除它们。')),
        h('div', { className: 'pc-outcome-files' }, files.slice(0, 10).join('\n') + (files.length > 10 ? '\n…' : ''))))
    }

    function StitchDialog({ folder, files, columns, prefs, onClose, onStart, onPickDirectory }) {
      const [format, setFormat] = useState('png')
      const [outDir, setOutDir] = useState(prefs.lastOutputDir || folder)
      const [name, setName] = useState(baseName(folder) + '_缩略图_' + nowStamp())
      const [error, setError] = useState('')
      const [busy, setBusy] = useState(false)
      const rows = Math.ceil(files.length / columns)
      const cell = 3840 / columns
      const height = Math.round(rows * cell) + 200
      const tooLarge = 3840 * height > 150000000
      const choose = async () => {
        try { const picked = await onPickDirectory(); if (picked) setOutDir(picked) } catch (err) { setError(err.message || String(err)) }
      }
      const start = async () => {
        if (!outDir.trim()) { setError(tr('请输入输出文件夹。')); return }
        const cleanName = name.trim()
        if (!cleanName) { setError(tr('请输入文件名。')); return }
        if (/[\\/:*?"<>|]/.test(cleanName)) { setError(tr('文件名不能包含 \\ / : * ? " < > | 字符。')); return }
        if (tooLarge) { setError(tr('拼接图尺寸过大（{w} × {h}）。请减少选中数量，或增加列数后再导出。', { w: 3840, h: height })); return }
        setError('')
        setBusy(true)
        try {
          const ok = await onStart({ folder, files, columns, outputDir: outDir.trim(), outputName: cleanName, format }, { lastOutputDir: outDir.trim() })
          if (ok) onClose()
        } finally { setBusy(false) }
      }
      return h(Modal, {
        title: tr('拼接缩略图'), onClose, width: 580,
        footer: h(React.Fragment, null,
          h('button', { type: 'button', className: 'pc-btn', onClick: onClose }, tr('取消')),
          h('button', { type: 'button', className: 'pc-btn primary', disabled: busy || tooLarge, onClick: start }, tr('开始导出'))),
      },
      h('div', { className: 'pc-form' },
        h('div', { className: 'pc-hint' }, tr('将把 {count} 张选中图片按当前网格的 {cols} 列拼接，总宽 3840px，并在底部保留原作署名。', { count: files.length, cols: columns })),
        tooLarge
          ? h('div', { className: 'pc-error', role: 'alert' }, tr('拼接图尺寸过大（{w} × {h}）。请减少选中数量，或增加列数后再导出。', { w: 3840, h: height }))
          : h('div', { className: 'pc-hint' }, tr('预计尺寸：{w} × {h} 像素', { w: 3840, h: height })),
        h('div', { className: 'pc-row' },
          h('label', { className: 'pc-field', style: { flex: '1 1 160px' } },
            h('span', { className: 'pc-label' }, tr('输出格式')),
            h('select', { className: 'pc-select', value: format, onChange: (event) => setFormat(event.target.value), 'aria-label': tr('输出格式') },
              h('option', { value: 'png' }, 'PNG'), h('option', { value: 'jpg' }, 'JPG'))),
          h('label', { className: 'pc-field', style: { flex: '1 1 220px' } },
            h('span', { className: 'pc-label' }, tr('输出文件夹')),
            h('div', { className: 'pc-row' },
              h('input', { className: 'pc-input', style: { flex: '1 1 160px' }, value: outDir, 'aria-label': tr('输出文件夹'), onChange: (event) => setOutDir(event.target.value) }),
              h('button', { type: 'button', className: 'pc-btn small', onClick: choose }, icon('folder', 14), tr('选择文件夹…'))))),
        h('label', { className: 'pc-field' },
          h('span', { className: 'pc-label' }, tr('文件名（不含后缀）')),
          h('div', { className: 'pc-row' },
            h('input', { className: 'pc-input', style: { flex: '1 1 200px' }, value: name, placeholder: tr('例如 旅行_精选'), 'aria-label': tr('文件名（不含后缀）'), onChange: (event) => setName(event.target.value) }),
            h('span', { className: 'pc-hint' }, format === 'png' ? '.png' : '.jpg'))),
        h('div', { className: 'pc-hint' }, tr('同名文件会自动追加 (1)、(2)…，不会覆盖。')),
        error ? h('div', { className: 'pc-error', role: 'alert' }, error) : null))
    }

    function BatchExportDialog({ folder, files, prefs, onClose, onStart, onPickDirectory }) {
      const [format, setFormat] = useState(prefs.exportFormat === 'png' ? 'png' : 'jpg')
      const [longEdge, setLongEdge] = useState(prefs.exportLongEdge || '')
      const [maxMB, setMaxMB] = useState(prefs.exportMaxMB || '')
      const [outDir, setOutDir] = useState(prefs.lastOutputDir || folder)
      const [error, setError] = useState('')
      const [busy, setBusy] = useState(false)
      const choose = async () => {
        try { const picked = await onPickDirectory(); if (picked) setOutDir(picked) } catch (err) { setError(err.message || String(err)) }
      }
      const start = async () => {
        if (!outDir.trim()) { setError(tr('请输入输出文件夹。')); return }
        const edgeText = longEdge.trim()
        if (edgeText && (!/^\d+$/.test(edgeText) || Number(edgeText) < 1)) { setError(tr('请输入正整数。')); return }
        const sizeText = maxMB.trim()
        if (sizeText && (!Number.isFinite(Number(sizeText)) || Number(sizeText) <= 0)) { setError(tr('文件大小请输入正数（MB）。')); return }
        setError('')
        setBusy(true)
        try {
          const ok = await onStart({
            folder, files, outputDir: outDir.trim(), format,
            longEdge: edgeText || undefined, maxSizeMB: sizeText || undefined,
          }, { format, maxMB: sizeText, longEdge: edgeText, lastOutputDir: outDir.trim() })
          if (ok) onClose()
        } finally { setBusy(false) }
      }
      return h(Modal, {
        title: tr('批量图片调整导出'), onClose, width: 580,
        footer: h(React.Fragment, null,
          h('button', { type: 'button', className: 'pc-btn', onClick: onClose }, tr('取消')),
          h('button', { type: 'button', className: 'pc-btn primary', disabled: busy, onClick: start }, tr('开始导出'))),
      },
      h('div', { className: 'pc-form' },
        h('div', { className: 'pc-hint' }, tr('已选 {count} 张图片。文件名沿用原文件名，同名自动追加序号。', { count: files.length })),
        h('div', { className: 'pc-row' },
          h('label', { className: 'pc-field', style: { flex: '1 1 160px' } },
            h('span', { className: 'pc-label' }, tr('目标格式')),
            h('select', { className: 'pc-select', value: format, onChange: (event) => setFormat(event.target.value), 'aria-label': tr('目标格式') },
              h('option', { value: 'jpg' }, 'JPG'), h('option', { value: 'png' }, 'PNG'))),
          h('label', { className: 'pc-field', style: { flex: '1 1 180px' } },
            h('span', { className: 'pc-label' }, tr('长边像素')),
            h('input', { className: 'pc-input', value: longEdge, inputMode: 'numeric', placeholder: tr('留空保持原分辨率；输入后每张图的最长边缩放到该值。'), 'aria-label': tr('长边像素'), onChange: (event) => setLongEdge(event.target.value) }))),
        h('div', { className: 'pc-hint' }, tr('留空保持原分辨率；输入后每张图的最长边缩放到该值。')),
        h('label', { className: 'pc-field' },
          h('span', { className: 'pc-label' }, tr('文件大小上限（MB）')),
          h('input', { className: 'pc-input', style: { maxWidth: '220px' }, value: maxMB, inputMode: 'decimal', placeholder: tr('留空则按最高品质导出'), 'aria-label': tr('文件大小上限（MB）'), onChange: (event) => setMaxMB(event.target.value) })),
        h('div', { className: 'pc-hint' }, tr('JPG 通过品质控制体积；PNG 无损，忽略该限制。')),
        h('label', { className: 'pc-field' },
          h('span', { className: 'pc-label' }, tr('输出文件夹')),
          h('div', { className: 'pc-row' },
            h('input', { className: 'pc-input', style: { flex: '1 1 230px' }, value: outDir, 'aria-label': tr('输出文件夹'), onChange: (event) => setOutDir(event.target.value) }),
            h('button', { type: 'button', className: 'pc-btn', onClick: choose }, icon('folder', 15), tr('选择文件夹…')))),
        error ? h('div', { className: 'pc-error', role: 'alert' }, error) : null))
    }

    function AiSelectionDialog({ images, groups, selectedNames = [], defaultBatchSize = AI_DEFAULT_BATCH_SIZE, savedAiCount = 0, onClose, onStart, onLoadSaved }) {
      const configuredBatchSize = Number.isInteger(defaultBatchSize) && defaultBatchSize >= 1 && defaultBatchSize <= AI_MAX_BATCH_SIZE
        ? defaultBatchSize : AI_DEFAULT_BATCH_SIZE
      const initialPlan = useMemo(() => aiSelectionPlan(images, groups, {
        batchSize: configuredBatchSize, includeSameName: false, selectedNames,
      }), [images, groups, configuredBatchSize, selectedNames])
      const [pickText, setPickText] = useState(String(initialPlan.defaultPickCount || 1))
      const [includeSameName, setIncludeSameName] = useState(false)
      const [useHdImages, setUseHdImages] = useState(false)
      const [busy, setBusy] = useState(false)
      const [, setClockTick] = useState(0)
      useEffect(() => {
        const timer = setInterval(() => setClockTick((value) => value + 1), 30000)
        return () => clearInterval(timer)
      }, [])
      const plan = aiSelectionPlan(images, groups, {
        batchSize: configuredBatchSize, includeSameName, selectedNames,
      })
      const pickNumber = Number(pickText)
      const pickInteger = /^\d+$/.test(pickText.trim()) && Number.isInteger(pickNumber) && pickNumber >= 1
      let validation = ''
      if (!pickInteger) validation = tr('需要选中的图片数量（默认为选中组数）必须为正整数。')
      else if (plan.total === 0) validation = tr('没有可提交给 AI 的图片。')
      else if (pickNumber > plan.total) validation = tr('需要选中的图片数量（默认为选中组数）不能超过候选图片数量（{total} 张）。', { total: plan.total })
      const cost = aiSelectionCost(useHdImages, plan.total, new Date())
      const warnings = []
      if (!plan.grouped) warnings.push(tr('使用分组筛选以提升精准度'))
      if (includeSameName) warnings.push(tr('排除同名图片以降低开销'))
      if (useHdImages) warnings.push(tr('使用低清图片以降低开销'))
      const start = async () => {
        if (validation || busy) return
        setBusy(true)
        try {
          const payload = { batchSize: configuredBatchSize, pickCount: pickNumber, includeSameName, useHdImages }
          if (plan.selectedOnly) payload.files = plan.names
          const ok = await onStart(payload)
          if (ok) onClose()
        } finally { setBusy(false) }
      }
      return h(Modal, {
        title: tr('自动选片'), onClose, width: 620,
        footer: h(React.Fragment, null,
          h('button', { type: 'button', className: 'pc-btn', onClick: onClose }, tr('取消')),
          h('button', {
            type: 'button', className: 'pc-btn', disabled: savedAiCount <= 0,
            title: savedAiCount > 0 ? tr('加载保存在输出文件中的上次自动选图结果') : tr('没有可加载的上次选图结果。'),
            onClick: onLoadSaved,
          }, icon('refresh', 14), tr('加载上次选图结果')),
          h('button', { type: 'button', className: 'pc-btn primary', disabled: busy || Boolean(validation), onClick: start },
            busy ? tr('正在准备…') : tr('开始自动选图'))),
      },
      h('div', { className: 'pc-form' },
        h('div', { className: 'pc-hint' }, tr('使用 DeepSeek Flash 对图片进行比较，并根据模型评分自动勾选最佳图片。')),
        h('div', { className: 'pc-hint' }, plan.selectedOnly
          ? tr('已选择图片：本次仅使用选中的 {input} 张图片参与自动选片（同名筛选后候选 {count} 张）。', { input: plan.inputCount, count: plan.total })
          : tr('未选择图片：本次使用当前文件夹的全部图片参与自动选片（同名筛选后候选 {count} 张）。', { count: plan.total })),
        h('label', { className: 'pc-field', style: { maxWidth: '360px' } },
          h('span', { className: 'pc-label' }, tr('需要选中的图片数量（默认为选中组数）')),
          h('input', {
            className: 'pc-input', type: 'number', min: 1, max: Math.max(1, plan.total), step: 1,
            value: pickText, 'aria-label': tr('需要选中的图片数量（默认为选中组数）'),
            onChange: (event) => setPickText(event.target.value),
          })),
        h('div', { className: 'pc-hint' }, tr('已有分组时按分组边界逐组提交，不会跨组凑满数量；单组超过上限时在本组内分批。')),
        h('div', { className: 'pc-hint' }, tr('候选 {count} 张 · 共 {batches} 批。', { count: plan.total, batches: plan.batches.length })),
        h('label', { className: 'pc-checkbox' },
          h('input', { type: 'checkbox', checked: includeSameName, onChange: (event) => setIncludeSameName(event.target.checked) }),
          tr('包含同名图片')),
        h('div', { className: 'pc-hint' }, tr('关闭时，同名但不同后缀（例如 ARW 与 JPG）只保留一张，优先 JPG/PNG；开启后全部计入。')),
        h('label', { className: 'pc-checkbox' },
          h('input', { type: 'checkbox', checked: useHdImages, onChange: (event) => setUseHdImages(event.target.checked) }),
          tr('使用高清图片')),
        h('div', { className: 'pc-hint' }, tr('高清约 1000 tokens/张，低清约 200 tokens/张。')),
        warnings.length > 0 ? h('div', { className: 'pc-ai-warnings' },
          warnings.map((text, index) => h('div', { className: 'pc-ai-warning', key: index }, icon('warning', 15), h('span', null, text)))) : null,
        h('div', { className: 'pc-ai-cost', role: 'status' },
          h('div', { className: 'pc-ai-cost-title' }, tr('开销预测')),
          h('div', { className: 'pc-ai-cost-row' },
            h('span', null, tr('预计 Tokens')),
            h('strong', null, tr('{tokens} tokens', { tokens: formatAiNumber(cost.tokens) }))),
          h('div', { className: 'pc-ai-cost-row' },
            h('span', null, tr('预计费用')),
            h('strong', null, tr('¥{cny} / ${usd}', { cny: formatAiMoney(cost.cnyMicro), usd: formatAiMoney(cost.usdMicro) }))),
          h('div', { className: 'pc-hint' },
            tr('{count} 张 × {perImage} tokens/张 · 当前为{period}费率', {
              count: plan.total, perImage: cost.tokenPerImage, period: cost.period === 'peak' ? tr('高峰') : tr('空闲'),
            })),
          h('div', { className: 'pc-hint' }, tr('高峰时段为北京时间工作日 9:00–12:00、14:00–18:00；其余时间为空闲时段。'))),
        validation ? h('div', { className: 'pc-error', role: 'alert' }, validation) : null))
    }

    function AiSelectionProgressDialog({ job, onClose, onCancel }) {
      const total = Math.max(0, Number(job.total) || 0)
      const done = Math.max(0, Math.min(total || Number(job.progress) || 0, Number(job.progress) || 0))
      const percent = total > 0 ? Math.round(clamp(done / total, 0, 1) * 100) : null
      const cancelling = job.cancelling === true
      const message = cancelling ? tr('正在取消…') : (job.message || tr('正在准备自动选片…'))
      return h(Modal, {
        title: tr('正在自动选片'), onClose, width: 580,
        footer: h(React.Fragment, null,
          h('button', { type: 'button', className: 'pc-btn', disabled: cancelling, onClick: onCancel }, cancelling ? tr('正在取消…') : tr('取消选片')),
          h('button', { type: 'button', className: 'pc-btn primary', onClick: onClose }, tr('后台运行'))),
      },
      h('div', { className: 'pc-form' },
        h('div', { className: 'pc-cover-warning' }, icon('info', 16), h('span', null,
          tr('正在使用 DeepSeek Flash 对比图片。关闭此窗口后会继续在后台运行，也可以在任务栏取消。'))),
        h('div', { className: 'pc-group-progress' },
          h('div', {
            className: 'pc-progress' + (total > 0 ? '' : ' indeterminate'), role: 'progressbar',
            'aria-valuemin': 0, 'aria-valuemax': total || 100, 'aria-valuenow': total > 0 ? done : undefined,
          }, h('span', { style: { width: total > 0 ? percent + '%' : '35%' } })),
          h('div', { className: 'pc-group-progress-meta' },
            h('span', null, message),
            h('span', null, total > 0 ? tr('{done} / {total} · {percent}%', { done, total, percent }) : tr('正在准备…')))),
        h('div', { className: 'pc-hint' }, tr('每批返回后会更新对比进度；完成后自动选中模型评分最高的图片。'))))
    }

    function GroupingProgressDialog({ job, onClose, onCancel }) {
      const total = Math.max(0, Number(job.total) || 0)
      const done = Math.max(0, Math.min(total || Number(job.progress) || 0, Number(job.progress) || 0))
      const percent = total > 0 ? Math.round(clamp(done / total, 0, 1) * 100) : null
      const cancelling = job.cancelling === true
      const message = cancelling ? tr('正在取消…') : (job.message || tr('正在读取并预处理图片…'))
      return h(Modal, {
        title: tr('正在分析相似图片'), onClose, width: 580,
        footer: h(React.Fragment, null,
          h('button', { type: 'button', className: 'pc-btn', disabled: cancelling, onClick: onCancel }, cancelling ? tr('正在取消…') : tr('取消分类')),
          h('button', { type: 'button', className: 'pc-btn primary', onClick: onClose }, tr('后台运行'))),
      },
      h('div', { className: 'pc-form' },
        h('div', { className: 'pc-cover-warning' }, icon('info', 16), h('span', null,
          tr('将对当前文件夹的全部 {total} 张图片重新读取并预处理：转为灰度、保持宽高比缩放，按 2%–98% 分位裁剪高光与阴影，再做零均值、单位标准差归一化，最后比较 dHash、aHash 与标准化灰度缩略图的相关系数。重新分组会替换已有分组（包括手动调整）；对比在后台线程中进行，请稍候。', { total: total || job.total || 0 }))),
        h('div', { className: 'pc-group-progress' },
          h('div', {
            className: 'pc-progress' + (total > 0 ? '' : ' indeterminate'), role: 'progressbar',
            'aria-valuemin': 0, 'aria-valuemax': total || 100, 'aria-valuenow': total > 0 ? done : undefined,
          }, h('span', { style: { width: total > 0 ? percent + '%' : '35%' } })),
          h('div', { className: 'pc-group-progress-meta' },
            h('span', null, message),
            h('span', null, total > 0 ? tr('{done} / {total} · {percent}%', { done, total, percent }) : tr('正在准备…')))),
        h('div', { className: 'pc-hint' }, tr('完成后会按组显示横线与分组复选框，并重新加载已选中的图片。'))))
    }

    function FaceGroupingProgressDialog({ job, onClose, onCancel }) {
      const total = Math.max(0, Number(job.total) || 0)
      const done = Math.max(0, Math.min(total || Number(job.progress) || 0, Number(job.progress) || 0))
      const percent = total > 0 ? Math.round(clamp(done / Math.max(1, total), 0, 1) * 100) : null
      const cancelling = job.cancelling === true
      const message = cancelling ? tr('正在取消…') : (job.message || tr('正在准备人物分组…'))
      return h(Modal, {
        title: tr('正在分析人物'), onClose, width: 580,
        footer: h(React.Fragment, null,
          h('button', { type: 'button', className: 'pc-btn', disabled: cancelling, onClick: onCancel }, cancelling ? tr('正在取消…') : tr('取消人物分组')),
          h('button', { type: 'button', className: 'pc-btn primary', onClick: onClose }, tr('后台运行'))),
      },
      h('div', { className: 'pc-form' },
        h('div', { className: 'pc-cover-warning' }, icon('info', 16), h('span', null,
          tr('所有识别都在本机运行，照片不会上传。'))),
        h('div', { className: 'pc-group-progress' },
          h('div', {
            className: 'pc-progress' + (total > 0 ? '' : ' indeterminate'), role: 'progressbar',
            'aria-valuemin': 0, 'aria-valuemax': total || 100, 'aria-valuenow': total > 0 ? done : undefined,
          }, h('span', { style: { width: total > 0 ? percent + '%' : '35%' } })),
          h('div', { className: 'pc-group-progress-meta' },
            h('span', null, message),
            h('span', null, total > 0 ? tr('{done} / {total} · {percent}%', { done, total, percent }) : tr('正在准备…')))),
        h('div', { className: 'pc-hint' }, tr('ArcFace 用于人脸身份，人体 ReID 用于背影辅助；完成后会显示人物卡片。'))))
    }

    function GroupingDialog({
      folder, imageCount, savedGroupCount, selectedTier, tiers, faceResult = null, faceStatus = null, faceParams,
      onClose, onUseSaved, onRegroup, onOpenSettings, onStartPeople, onSelectPerson, initialTab = 'people',
    }) {
      const normalizedTiers = normalizeGroupingTiers(tiers)
      const normalizedFaceParams = normalizeFaceGrouping(faceParams)
      const [tierId, setTierId] = useState(() => validGroupingTier(selectedTier))
      const [activeTab, setActiveTab] = useState(() => initialTab === 'similar' ? 'similar' : 'people')
      const selectedMeta = GROUPING_TIER_META.find((meta) => meta.id === tierId) || GROUPING_TIER_META[1]
      const hasSaved = savedGroupCount > 0
      const peopleGroups = faceResult && Array.isArray(faceResult.groups) ? faceResult.groups : []
      const peopleStats = faceResult && faceResult.stats ? faceResult.stats : null
      const faceReady = faceStatus && faceStatus.available === true
      const missingFaceItems = faceStatus ? [...(faceStatus.missingDependencies || []), ...(faceStatus.missingModels || [])] : []
      const tabs = [
        { id: 'people', label: '人物分组' },
        { id: 'similar', label: '相似分组' },
      ]
      const peopleFooter = h('button', {
        type: 'button', className: 'pc-btn primary', disabled: imageCount === 0 || !faceReady || typeof onStartPeople !== 'function',
        title: faceReady ? '' : tr('人物分组环境未就绪'), onClick: onStartPeople,
      }, icon('group', 14), tr('开始人物分组'))
      const similarFooter = h(React.Fragment, null,
        h('button', { type: 'button', className: 'pc-btn', disabled: !hasSaved, onClick: onUseSaved }, icon('refresh', 14), tr('使用上次分组')),
        h('button', { type: 'button', className: 'pc-btn primary', disabled: imageCount === 0, onClick: () => onRegroup(tierId) }, icon('group', 14), tr('重新分组')))
      const similarPanel = h('div', { className: 'pc-form', role: 'tabpanel' },
        h('div', { className: 'pc-field' },
          h('span', { className: 'pc-label' }, tr('选择相似度档位')),
          h('div', { className: 'pc-tier-grid', role: 'group', 'aria-label': tr('选择相似度档位') },
            GROUPING_TIER_META.map((meta) => {
              const selected = tierId === meta.id
              const params = normalizedTiers[meta.id]
              return h('button', {
                key: meta.id, type: 'button', className: 'pc-tier-option' + (selected ? ' is-selected' : ''),
                'aria-pressed': selected, onClick: () => setTierId(meta.id),
              },
              h('span', { className: 'pc-tier-option-title' }, selected ? icon('check', 14) : null, tr(meta.label)),
              h('span', { className: 'pc-tier-option-meta' }, tr('dHash ≤{d} · aHash ≤{a} · 宽高比容差 ≤{aspect} · 相关系数 ≥{corr}', {
                d: params.dThreshold, a: params.aThreshold,
                aspect: formatTierNumber(params.aspectTolerance * 100) + '%',
                corr: formatTierNumber(params.correlationThreshold),
              })))
            }))),
        h('div', { className: 'pc-row', style: { justifyContent: 'flex-end' } },
          h('button', { type: 'button', className: 'pc-btn small', onClick: onOpenSettings }, icon('settings', 14), tr('调整档位参数…'))),
        h('div', { className: 'pc-hint' }, hasSaved
          ? tr('上次分组：{count} 组。直接读取已有结果，不会重新计算。', { count: savedGroupCount })
          : tr('当前文件夹还没有已保存的分组结果。')),
        h('div', { className: 'pc-cover-warning' }, tr('将对当前文件夹的全部 {count} 张图片按“{tier}”重新计算；已有分组（包括手动调整）会被替换。', {
          count: imageCount, tier: tr(selectedMeta.label),
        })))
      const faceSummary = normalizedFaceParams.bodyEnabled
        ? tr('当前参数：ArcFace ≥{face}，人脸检测 ≥{det}，最小人脸 {size}px，人体 ReID ≥{body}，连续补全最多 {gap} 张', {
          face: formatTierNumber(normalizedFaceParams.faceThreshold), det: formatTierNumber(normalizedFaceParams.faceDetScore),
          size: normalizedFaceParams.minFaceSize, body: formatTierNumber(normalizedFaceParams.bodyReidThreshold),
          gap: normalizedFaceParams.continuityMaxGap,
        })
        : tr('当前参数：ArcFace ≥{face}，人脸检测 ≥{det}，最小人脸 {size}px；人体 ReID 背影辅助已关闭', {
          face: formatTierNumber(normalizedFaceParams.faceThreshold), det: formatTierNumber(normalizedFaceParams.faceDetScore),
          size: normalizedFaceParams.minFaceSize,
        })
      const peoplePanel = h('div', { className: 'pc-form', role: 'tabpanel' },
        h('div', { className: 'pc-hint' }, tr('在本机用 ArcFace 识别人脸，并用人体 ReID 辅助识别背影和无脸照片；所有推理均在本地进行，不上传照片。')),
        faceStatus === null
          ? h('div', { className: 'pc-hint' }, tr('正在检查人物分组环境…'))
          : !faceReady
            ? h('div', { className: 'pc-error', role: 'alert' },
              tr('人物分组环境未就绪。') + (faceStatus.error ? ' ' + faceStatus.error : '') +
              (missingFaceItems.length ? ' ' + tr('缺少：') + ' ' + missingFaceItems.join('、') : '') +
              (faceStatus.modelDir ? ' ' + tr('模型目录：') + ' ' + faceStatus.modelDir : ''))
            : h('div', { className: 'pc-hint' }, tr('本地 ArcFace 与人体 ReID 已就绪。')),
        h('div', { className: 'pc-row', style: { justifyContent: 'space-between', alignItems: 'flex-start' } },
          h('div', { className: 'pc-hint' }, faceSummary),
          h('button', { type: 'button', className: 'pc-btn small', onClick: onOpenSettings }, icon('settings', 14), tr('调整识别参数…'))),
        h('div', { className: 'pc-hint' }, tr('同一人物可以在多张照片中重复出现；合影会同时归入出现的各个人物。点击人物卡片可选中该人物的全部照片。')),
        peopleStats ? h('div', { className: 'pc-people-summary' },
          tr('发现 {people} 位人物，涉及 {photos} 张照片。', { people: peopleStats.peopleCount || peopleGroups.length, photos: peopleStats.photosWithPeople || 0 }) +
          (peopleStats.provisionalCount ? ' ' + tr('其中 {count} 组只有背影/无正脸。', { count: peopleStats.provisionalCount }) : '') +
          (peopleStats.continuityAssignments ? ' ' + tr('连续拍摄推断补全 {count} 张。', { count: peopleStats.continuityAssignments }) : '')) : null,
        peopleGroups.length > 0
          ? h('div', { className: 'pc-person-grid' }, peopleGroups.map((group) => {
            const coverName = group.cover && group.cover.name ? group.cover.name : group.photos[0]
            const hasContinuity = group.evidence && Object.values(group.evidence).some((entry) => Array.isArray(entry.methods) && entry.methods.includes('continuity'))
            return h('button', {
              key: group.id || group.name, type: 'button', className: 'pc-person-card',
              title: tr('选中该人物的 {count} 张照片', { count: group.photos.length }),
              onClick: () => onSelectPerson(group.photos),
            },
            h('img', { className: 'pc-person-cover', src: apiUrl('/thumb', { folder, name: coverName, edge: 256 }), alt: '', loading: 'lazy' }),
            h('span', { className: 'pc-person-name' }, group.name),
            h('span', { className: 'pc-person-count' }, tr('{count} 张照片', { count: group.photos.length })),
            group.provisional ? h('span', { className: 'pc-person-badge' }, tr('仅背影/无正脸')) : null,
            hasContinuity ? h('span', { className: 'pc-person-badge' }, tr('含连续拍摄推断')) : null)
          }))
          : faceResult
            ? h('div', { className: 'pc-hint' }, tr('当前没有识别到可分组的人物。'))
            : h('div', { className: 'pc-hint' }, tr('尚未进行人物分组。点击下方“开始人物分组”。')),
        faceResult && Array.isArray(faceResult.failed) && faceResult.failed.length > 0
          ? h('div', { className: 'pc-hint' }, tr('有 {count} 张图片分析失败，已跳过。', { count: faceResult.failed.length }))
          : null)
      return h(Modal, {
        title: tr('图片分组'), onClose, width: activeTab === 'people' ? 840 : 720,
        footer: activeTab === 'people' ? peopleFooter : similarFooter,
      },
      h('div', { className: 'pc-form' },
        h('div', { className: 'pc-tabs', role: 'tablist', 'aria-label': tr('分组类型') },
          tabs.map((tab) => h('button', {
            key: tab.id, type: 'button', role: 'tab', className: 'pc-tab' + (activeTab === tab.id ? ' is-active' : ''),
            'aria-selected': activeTab === tab.id, onClick: () => setActiveTab(tab.id),
          }, tr(tab.label)))),
        activeTab === 'people' ? peoplePanel : similarPanel))
    }

    function OutcomeModal({ outcome, onClose, onOpenFolder, onReveal }) {
      const result = outcome.result
      const error = outcome.error
      const cancelled = outcome.cancelled === true
      if (error && !cancelled) {
        return h(Modal, {
          title: tr(outcome.kind === 'ai-selection' ? '自动选片失败' : '操作失败'), onClose, width: 500,
          footer: h('button', { type: 'button', className: 'pc-btn primary', onClick: onClose }, tr('确定')),
        }, h('div', { className: 'pc-form' },
          h('div', { className: 'pc-error', role: 'alert' }, error),
          h('div', { className: 'pc-hint' }, tr('刚才的任务已结束。'))))
      }
      if (!result) {
        return h(Modal, {
          title: cancelled ? tr('任务已取消') : tr('操作完成'), onClose, width: 460,
          footer: h('button', { type: 'button', className: 'pc-btn primary', onClick: onClose }, tr('确定')),
        }, h('div', { className: 'pc-form' },
          cancelled ? h('div', { className: 'pc-cover-warning' }, tr('已完成的更改不会回滚。')) : null,
          h('div', { className: 'pc-hint' }, tr('刚才的任务已结束。'))))
      }
      const kind = result.kind
      const count = Number(result.succeeded ?? result.count ?? 0)
      const total = Number(result.total ?? count)
      if (kind === 'ai-selection') {
        const chosen = Array.isArray(result.selected) ? result.selected : []
        const requested = Number(result.requested) || chosen.length
        const usage = result.usage || {}
        const failedImages = Array.isArray(result.failedImages) ? result.failedImages : []
        const failedBatches = Array.isArray(result.failedBatches) ? result.failedBatches : []
        return h(Modal, {
          title: tr('自动选片完成'), onClose, width: 620,
          footer: h('button', { type: 'button', className: 'pc-btn primary', onClick: onClose }, tr('确定')),
        },
        h('div', { className: 'pc-form' },
          h('div', { className: 'pc-hint' },
            tr('已自动选中 {count} 张图片（共提交 {total} 张，请求选中 {requested} 张）。', {
              count: chosen.length, total, requested,
            })),
          chosen.length > 0 ? h('div', null,
            h('div', { className: 'pc-label' }, tr('选中的图片')),
            h('div', { className: 'pc-outcome-files' }, chosen.slice(0, 60).join('\n')),
            chosen.length > 60 ? h('div', { className: 'pc-hint' }, tr('已有 {count} 项未显示。', { count: chosen.length - 60 })) : null) : null,
          chosen.length < requested ? h('div', { className: 'pc-cover-warning' }, tr('实际选中的数量少于请求数量，请检查失败信息。')) : null,
          h('div', { className: 'pc-hint' }, tr('实际用量：输入 {input} tokens · 输出 {output} tokens', {
            input: formatAiNumber(usage.inputTokens || 0), output: formatAiNumber(usage.outputTokens || 0),
          })),
          failedImages.length > 0 ? h('div', null,
            h('div', { className: 'pc-error' }, tr('部分图片读取失败：') + ' ' + failedImages.length),
            h('ul', { className: 'pc-outcome-list' }, failedImages.slice(0, 12).map((entry, index) => (
              h('li', { key: index }, entry.name + '：' + entry.error)
            )))) : null,
          failedBatches.length > 0 ? h('div', null,
            h('div', { className: 'pc-error' }, tr('部分批次对比失败：') + ' ' + failedBatches.length),
            h('ul', { className: 'pc-outcome-list' }, failedBatches.slice(0, 12).map((entry, index) => (
              h('li', { key: index }, tr('第 {index} 批：{error}', { index: entry.batch, error: entry.error }))
            )))) : null))
      }
      const files = Array.isArray(result.files) ? result.files : []
      const skipped = Array.isArray(result.skipped) ? result.skipped : []
      const failed = Array.isArray(result.failed) ? result.failed : []
      let title = tr('操作完成')
      if (cancelled) title = tr('任务已取消')
      else if (kind === 'transfer') title = tr(result.operation === 'move' ? '移动完成' : '复制完成')
      else if (kind === 'batch-export' || kind === 'single-export' || kind === 'stitch') title = tr('导出完成')
      const targetDir = result.targetDir || ''
      const outPath = result.outPath || ''
      const folderForOpen = targetDir
      return h(Modal, {
        title, onClose, width: 620,
        footer: h(React.Fragment, null,
          folderForOpen ? h('button', { type: 'button', className: 'pc-btn', onClick: () => { void onReveal(folderForOpen) } }, icon('folder', 14), tr('在文件管理器中打开')) : null,
          folderForOpen ? h('button', { type: 'button', className: 'pc-btn', onClick: () => { onClose(); onOpenFolder(folderForOpen) } }, tr('在选片助手中打开')) : null,
          h('button', { type: 'button', className: 'pc-btn primary', onClick: onClose }, tr('确定'))),
      },
      h('div', { className: 'pc-form' },
        cancelled ? h('div', { className: 'pc-cover-warning' }, tr('已完成的更改不会回滚。')) : null,
        h('div', { className: 'pc-hint' }, tr('成功 {succeeded} · 跳过 {skipped} · 失败 {failed}（共 {total} 项）', { succeeded: count, skipped: skipped.length, failed: failed.length, total })),
        targetDir ? h('div', { className: 'pc-row pc-label' }, tr('目标文件夹：{path}', { path: targetDir })) : null,
        outPath ? h('div', { className: 'pc-row pc-label' }, tr('输出文件：{path}', { path: outPath })) : null,
        files.length ? h('div', null,
          h('div', { className: 'pc-label' }, tr('文件列表')),
          h('div', { className: 'pc-outcome-files' }, files.slice(0, 60).join('\n')),
          files.length > 60 ? h('div', { className: 'pc-hint' }, tr('已有 {count} 项未显示。', { count: files.length - 60 })) : null) : null,
        skipped.length ? h('div', null,
          h('div', { className: 'pc-label' }, tr('跳过 {count} 个同名文件（未覆盖）：', { count: skipped.length })),
          h('ul', { className: 'pc-outcome-list' }, skipped.slice(0, 30).map((name) => h('li', { key: name }, name))),
          skipped.length > 30 ? h('div', { className: 'pc-hint' }, tr('已有 {count} 项未显示。', { count: skipped.length - 30 })) : null) : null,
        failed.length ? h('div', null,
          h('div', { className: 'pc-error' }, tr('失败 {count} 个：', { count: failed.length })),
          h('ul', { className: 'pc-outcome-list' }, failed.slice(0, 30).map((entry, index) => h('li', { key: index }, entry.name + '：' + entry.error))),
          failed.length > 30 ? h('div', { className: 'pc-hint' }, tr('已有 {count} 项未显示。', { count: failed.length - 30 })) : null) : null))
    }

    function useLocaleTick() {
      const [, setTick] = useState(0)
      useEffect(() => {
        if (!clientCtx || !clientCtx.locale || typeof clientCtx.locale.subscribe !== 'function') return undefined
        return clientCtx.locale.subscribe(() => setTick((value) => value + 1))
      }, [])
    }

    function ViewAndSelectorPage() {
      useLocaleTick()
      const initialPrefs = useMemo(() => readPrefs(), [])
      const [prefs, setPrefs] = useState(initialPrefs)
      const prefsRef = useRef(prefs)
      prefsRef.current = prefs
      const updatePrefs = useCallback((patch) => {
        const prev = prefsRef.current
        const next = typeof patch === 'function' ? patch(prev) : { ...prev, ...patch }
        prefsRef.current = next
        writePrefs(next)
        setPrefs(next)
      }, [])
      const [pathInput, setPathInput] = useState(initialPrefs.lastFolder || '')
      const [folder, setFolder] = useState('')
      const folderRef = useRef('')
      folderRef.current = folder
      const [images, setImages] = useState([])
      const imagesRef = useRef(images)
      imagesRef.current = images
      const plainImagesRef = useRef([])
      const [similarGroups, setSimilarGroups] = useState([])
      const similarGroupsRef = useRef([])
      similarGroupsRef.current = similarGroups
      const [aiSelectPhoto, setAiSelectPhoto] = useState([])
      const aiSelectPhotoRef = useRef([])
      aiSelectPhotoRef.current = aiSelectPhoto
      const [faceGroups, setFaceGroups] = useState(null)
      const faceGroupsRef = useRef(null)
      faceGroupsRef.current = faceGroups
      const [groupsVisible, setGroupsVisible] = useState(false)
      const groupsVisibleRef = useRef(false)
      groupsVisibleRef.current = groupsVisible
      const layoutGroups = groupsVisible ? similarGroups : []
      const layoutGroupsRef = useRef(layoutGroups)
      layoutGroupsRef.current = layoutGroups
      const [groupAssignMode, setGroupAssignMode] = useState(false)
      const [counts, setCounts] = useState({ common: 0, raw: 0 })
      const [loadingFolder, setLoadingFolder] = useState(false)
      const [loadError, setLoadError] = useState('')
      const [selected, setSelected] = useState(() => new Set())
      const selectedRef = useRef(selected)
      selectedRef.current = selected
      const [lastClicked, setLastClicked] = useState(null)
      const lastClickedRef = useRef(null)
      lastClickedRef.current = lastClicked
      const [nameQuery, setNameQuery] = useState('')
      const queryOverrideRef = useRef(null)
      const [zoomIndex, setZoomIndex] = useState(() => clamp(Number(initialPrefs.zoomIndex) || 0, 0, ZOOM_LEVELS.length - 1))
      const [placeholder, setPlaceholder] = useState(0)
      const placeholderRef = useRef(0)
      placeholderRef.current = placeholder
      const [placeholderSection, setPlaceholderSection] = useState(0)
      const placeholderSectionRef = useRef(0)
      placeholderSectionRef.current = placeholderSection
      const [singleOffsetX, setSingleOffsetX] = useState(null)
      const singleOffsetRef = useRef(null)
      singleOffsetRef.current = singleOffsetX
      const [viewport, setViewport] = useState({ w: 0, h: 0, scrollTop: 0, scrollLeft: 0 })
      const [status, setStatus] = useState(null)
      const [statusLoading, setStatusLoading] = useState(false)
      const [job, setJob] = useState(null)
      const jobRef = useRef(null)
      const [outcome, setOutcome] = useState(null)
      const [modal, setModal] = useState(null)
      const modalRef = useRef(null)
      modalRef.current = modal
      const [groupingOpen, setGroupingOpen] = useState(false)
      const groupingOpenRef = useRef(false)
      groupingOpenRef.current = groupingOpen
      const [aiProgressOpen, setAiProgressOpen] = useState(false)
      const aiProgressOpenRef = useRef(false)
      aiProgressOpenRef.current = aiProgressOpen
      const [faceProgressOpen, setFaceProgressOpen] = useState(false)
      const faceProgressOpenRef = useRef(false)
      faceProgressOpenRef.current = faceProgressOpen
      const [faceStatus, setFaceStatus] = useState(null)
      const pendingGroupFocusRef = useRef(null)
      const [toast, setToast] = useState(null)
      const gridRef = useRef(null)
      const innerRef = useRef(null)
      const [innerOffset, setInnerOffset] = useState({ left: 0, top: 0 })
      const innerOffsetRef = useRef(innerOffset)
      innerOffsetRef.current = innerOffset
      const rootRef = useRef(null)
      const scrollTopRef = useRef(0)
      const pendingZoomRef = useRef(null)
      const doubleClickBaseRef = useRef(null)
      const handledJobRef = useRef(null)
      const startingJobRef = useRef(false)
      const initRef = useRef(false)
      const toastIdRef = useRef(0)
      const [, setCacheTick] = useState(0)
      const loaderRef = useRef(null)
      if (!loaderRef.current) loaderRef.current = new ImageLoadController(() => setCacheTick((value) => value + 1))
      const loader = loaderRef.current

      const notify = useCallback((message, kind = 'info') => {
        toastIdRef.current += 1
        setToast({ message, kind, id: toastIdRef.current })
      }, [])
      useEffect(() => {
        if (!toast) return undefined
        const timer = setTimeout(() => setToast((current) => (current && current.id === toast.id ? null : current)), toast.kind === 'error' ? 6500 : 4200)
        return () => clearTimeout(timer)
      }, [toast])

      const refreshStatus = useCallback(async (force = false) => {
        setStatusLoading(true)
        try {
          const data = force ? await api('/status', { body: { refresh: true } }) : await api('/status')
          setStatus(data)
          return data
        } catch (error) {
          const failed = { ok: false, error: error.message || String(error), python: { ok: false, error: error.message || String(error) } }
          setStatus(failed)
          return failed
        } finally { setStatusLoading(false) }
      }, [])
      useEffect(() => { void refreshStatus(false) }, [refreshStatus])
      const refreshFaceStatus = useCallback(async () => {
        try {
          const data = await api('/face-status')
          const info = data && data.face ? data.face : { available: false, error: '无法读取人物分组环境' }
          setFaceStatus(info)
          return info
        } catch (error) {
          const failed = { available: false, error: error.message || String(error), missingDependencies: [], missingModels: [] }
          setFaceStatus(failed)
          return failed
        }
      }, [])
      useEffect(() => {
        loader.configure({
          previewWorkers: prefs.previewWorkers,
          hqWorkers: prefs.hqWorkers,
          previewCacheSize: prefs.previewCacheSize,
          loadAllThumbnails: prefs.loadAllThumbnails,
        })
      }, [loader, prefs.previewWorkers, prefs.hqWorkers, prefs.previewCacheSize, prefs.loadAllThumbnails])
      useEffect(() => () => { loader.clear() }, [loader])

      const openFolder = useCallback(async (value, options = {}) => {
        const text = String(value ?? '').trim()
        if (!text) { setLoadError(tr('请先打开图片文件夹。')); return false }
        setLoadingFolder(true)
        setLoadError('')
        try {
          const data = await api('/list', { body: { folder: text, ...imageListingOptions(prefsRef.current) } })
          loader.clear()
          const loaded = orderImagesForGroups(data.images || [], data.grouping && data.grouping.groups)
          plainImagesRef.current = data.images || []
          pendingGroupFocusRef.current = { top: 0 }
          setGroupingOpen(false)
          setAiProgressOpen(false)
          setGroupAssignMode(false)
          placeholderRef.current = 0
          setPlaceholder(0)
          placeholderSectionRef.current = 0
          setPlaceholderSection(0)
          setSingleOffsetX(null)
          doubleClickBaseRef.current = null
          setFolder(data.folder)
          setImages(loaded.images)
          imagesRef.current = loaded.images
          setSimilarGroups(loaded.groups)
          similarGroupsRef.current = loaded.groups
          const savedAiSelection = data.grouping && Array.isArray(data.grouping.AiSelectPhoto) ? data.grouping.AiSelectPhoto : []
          setAiSelectPhoto(savedAiSelection)
          aiSelectPhotoRef.current = savedAiSelection
          const savedFaceGroups = data.grouping && data.grouping.FaceGroups ? data.grouping.FaceGroups : null
          setFaceGroups(savedFaceGroups)
          faceGroupsRef.current = savedFaceGroups
          setGroupsVisible(loaded.groups.length > 0)
          groupsVisibleRef.current = loaded.groups.length > 0
          setCounts(data.counts || { common: 0, raw: 0 })
          setSelected(new Set())
          selectedRef.current = new Set()
          setLastClicked(null)
          lastClickedRef.current = null
          setNameQuery('')
          queryOverrideRef.current = null
          setPathInput(data.folder)
          if (options.resetView !== false) {
            setZoomIndex(0)
            pendingZoomRef.current = null
            if (gridRef.current) { gridRef.current.scrollTop = 0; gridRef.current.scrollLeft = 0 }
            scrollTopRef.current = 0
            setViewport((prev) => ({ ...prev, scrollTop: 0, scrollLeft: 0 }))
            updatePrefs((prev) => ({
              ...prev, lastFolder: data.folder, zoomIndex: 0,
              recentFolders: [data.folder, ...(prev.recentFolders || []).filter((x) => x !== data.folder)].slice(0, 10),
            }))
          } else {
            updatePrefs((prev) => ({
              ...prev, lastFolder: data.folder,
              recentFolders: [data.folder, ...(prev.recentFolders || []).filter((x) => x !== data.folder)].slice(0, 10),
            }))
          }
          setModal(null)
          requestAnimationFrame(() => { if (rootRef.current) rootRef.current.focus({ preventScroll: true }) })
          return true
        } catch (error) {
          setLoadError(error.message || String(error))
          if (folderRef.current) setPathInput(folderRef.current)
          return false
        } finally { setLoadingFolder(false) }
      }, [loader, updatePrefs])

      useEffect(() => {
        if (initRef.current) return
        initRef.current = true
        const initial = prefsRef.current.lastFolder
        if (initial) { setPathInput(initial); void openFolder(initial, { resetView: true }) }
      }, [openFolder])

      const refreshFolder = useCallback(async () => {
        const current = folderRef.current
        if (!current) return
        try {
          const data = await api('/list', { body: { folder: current, ...imageListingOptions(prefsRef.current) } })
          loader.clear()
          const loaded = orderImagesForGroups(data.images || [], data.grouping && data.grouping.groups)
          plainImagesRef.current = data.images || []
          pendingGroupFocusRef.current = { top: 0 }
          setGroupingOpen(false)
          setAiProgressOpen(false)
          setGroupAssignMode(false)
          placeholderRef.current = 0
          setPlaceholder(0)
          placeholderSectionRef.current = 0
          setPlaceholderSection(0)
          setSingleOffsetX(null)
          doubleClickBaseRef.current = null
          setFolder(data.folder)
          setImages(loaded.images)
          imagesRef.current = loaded.images
          setSimilarGroups(loaded.groups)
          similarGroupsRef.current = loaded.groups
          const savedAiSelection = data.grouping && Array.isArray(data.grouping.AiSelectPhoto) ? data.grouping.AiSelectPhoto : []
          setAiSelectPhoto(savedAiSelection)
          aiSelectPhotoRef.current = savedAiSelection
          const savedFaceGroups = data.grouping && data.grouping.FaceGroups ? data.grouping.FaceGroups : null
          setFaceGroups(savedFaceGroups)
          faceGroupsRef.current = savedFaceGroups
          setGroupsVisible(loaded.groups.length > 0)
          groupsVisibleRef.current = loaded.groups.length > 0
          setCounts(data.counts || { common: 0, raw: 0 })
          setSelected(new Set())
          selectedRef.current = new Set()
          setLastClicked(null)
          lastClickedRef.current = null
          setNameQuery('')
          queryOverrideRef.current = null
        } catch (error) {
          notify(error.message || String(error), 'error')
        }
      }, [loader, notify])

      const pickDirectory = useCallback(async () => {
        const ws = (clientCtx && typeof clientCtx.get === 'function' && clientCtx.get('uiWorkspace')) || (clientCtx && clientCtx.uiWorkspace)
        if (!ws || typeof ws.pickDirectory !== 'function') {
          notify(tr('当前环境没有可用的文件夹选择器，请直接输入路径。'), 'error')
          return null
        }
        try {
          const picked = await ws.pickDirectory()
          return typeof picked === 'string' && picked ? picked : null
        } catch (error) {
          notify(error.message || String(error), 'error')
          return null
        }
      }, [notify])
      const pickMainFolder = useCallback(async () => {
        const picked = await pickDirectory()
        if (picked) { setPathInput(picked); await openFolder(picked, { resetView: true }) }
      }, [openFolder, pickDirectory])

      useEffect(() => {
        if (images.length === 0) { if (selected.size === 0) setNameQuery((prev) => (prev ? prev : '')); return }
        if (queryOverrideRef.current !== null) {
          setNameQuery(queryOverrideRef.current)
          queryOverrideRef.current = null
          return
        }
        const names = images.filter((item) => selected.has(item.name)).map((item) => item.name)
        setNameQuery(names.join(','))
      }, [selected, images])

      const selectAll = useCallback(() => {
        const list = imagesRef.current
        if (list.length === 0) return
        const next = new Set(list.map((item) => item.name))
        queryOverrideRef.current = list.map((item) => item.name).join(',')
        setSelected(next)
        selectedRef.current = next
        setLastClicked(list[list.length - 1].name)
      }, [])
      const clearSelection = useCallback(() => {
        const next = new Set()
        setSelected(next)
        selectedRef.current = next
        setLastClicked(null)
        lastClickedRef.current = null
        queryOverrideRef.current = ''
        setNameQuery('')
      }, [])
      const applyAiSelection = useCallback((names) => {
        const knownNames = new Set(imagesRef.current.map((item) => item.name))
        const chosen = (Array.isArray(names) ? names : []).filter((name) => knownNames.has(name))
        const next = new Set(chosen)
        setSelected(next)
        selectedRef.current = next
        queryOverrideRef.current = null
        const lastChosen = chosen.length > 0 ? chosen[chosen.length - 1] : null
        setLastClicked(lastChosen)
        lastClickedRef.current = lastChosen
        setAiSelectPhoto(chosen)
        aiSelectPhotoRef.current = chosen
        setGroupAssignMode(false)
        return chosen
      }, [])
      const loadLastAiSelection = useCallback(async () => {
        if (!folderRef.current) return false
        try {
          const data = await api('/groups?folder=' + encodeURIComponent(folderRef.current))
          const stored = Array.isArray(data.AiSelectPhoto) ? data.AiSelectPhoto : []
          aiSelectPhotoRef.current = stored
          setAiSelectPhoto(stored)
          const knownNames = new Set(imagesRef.current.map((item) => item.name))
          const saved = stored.filter((name) => knownNames.has(name))
          if (saved.length === 0) {
            notify(tr('没有可加载的上次选图结果。'), 'info')
            return false
          }
          applyAiSelection(saved)
          setModal(null)
          notify(tr('已加载上次选图结果（{count} 张）。', { count: saved.length }), 'info')
          return true
        } catch (error) {
          notify(error.message || String(error), 'error')
          return false
        }
      }, [applyAiSelection, notify])
      const selectPersonPhotos = useCallback((names) => {
        const knownNames = new Set(imagesRef.current.map((item) => item.name))
        const chosen = (Array.isArray(names) ? names : []).filter((name) => knownNames.has(name))
        if (chosen.length === 0) {
          notify(tr('没有可选中的人物照片。'), 'info')
          return false
        }
        const next = new Set(chosen)
        setSelected(next)
        selectedRef.current = next
        queryOverrideRef.current = null
        const lastChosen = chosen[chosen.length - 1]
        setLastClicked(lastChosen)
        lastClickedRef.current = lastChosen
        setGroupAssignMode(false)
        setModal(null)
        notify(tr('已选中该人物的 {count} 张照片。', { count: chosen.length }), 'info')
        return true
      }, [notify])
      const submitMatch = useCallback(async () => {
        if (!folderRef.current) { notify(tr('请先打开图片文件夹。'), 'info'); return }
        try {
          const data = await api('/match', { body: { folder: folderRef.current, query: nameQuery, formats: imageListingOptions(prefsRef.current).formats } })
          queryOverrideRef.current = data.matched.join(',')
          const next = new Set(data.matched)
          setSelected(next)
          selectedRef.current = next
          setLastClicked(data.matched.length ? data.matched[data.matched.length - 1] : null)
          if (data.unmatched && data.unmatched.length) notify(tr('未匹配：{names}', { names: data.unmatched.join('、') }), 'info')
          else if (data.tokens.length > 0 && data.matched.length === 0) notify(tr('文件名匹配未找到任何文件。'), 'info')
        } catch (error) { notify(error.message || String(error), 'error') }
      }, [nameQuery, notify])
      const toggleIndex = useCallback((index, shiftKey) => {
        const list = imagesRef.current
        const item = list[index]
        if (!item) return
        const next = new Set(selectedRef.current)
        const anchor = lastClickedRef.current
        if (shiftKey && anchor) {
          const anchorIndex = list.findIndex((candidate) => candidate.name === anchor)
          if (anchorIndex >= 0) {
            const start = Math.min(anchorIndex, index)
            const end = Math.max(anchorIndex, index)
            for (let i = start; i <= end; i += 1) next.add(list[i].name)
          } else if (next.has(item.name)) next.delete(item.name)
          else next.add(item.name)
        } else if (next.has(item.name)) next.delete(item.name)
        else next.add(item.name)
        queryOverrideRef.current = null
        selectedRef.current = next
        setSelected(next)
        setLastClicked(item.name)
        lastClickedRef.current = item.name
      }, [])
      const requireSelection = useCallback(() => {
        const names = imagesRef.current.filter((item) => selectedRef.current.has(item.name)).map((item) => item.name)
        if (names.length === 0) { notify(tr('没有选中图片，请先勾选或按文件名匹配。'), 'info'); return null }
        return names
      }, [notify])

      const startJob = useCallback(async (action, payload) => {
        if (jobRef.current || startingJobRef.current) { notify(tr('已有任务正在进行，请稍候。'), 'info'); return false }
        startingJobRef.current = true
        try {
          const data = await api('/job', { body: { action, ...payload } })
          jobRef.current = data.job
          setJob(data.job)
          setOutcome(null)
          return true
        } catch (error) {
          notify(error.message || String(error), 'error')
          return false
        } finally {
          startingJobRef.current = false
        }
      }, [notify])
      const cancelJob = useCallback(async () => {
        const current = jobRef.current
        if (!current) return
        try {
          const data = await api('/cancel', { body: { id: current.id } })
          jobRef.current = data.job
          setJob(data.job)
        } catch (error) { notify(error.message || String(error), 'error') }
      }, [notify])

      const toggleGroupSelection = useCallback((names) => {
        const list = Array.isArray(names) ? names : []
        if (list.length === 0) return
        const next = new Set(selectedRef.current)
        const allSelected = list.every((name) => next.has(name))
        if (allSelected) for (const name of list) next.delete(name)
        else for (const name of list) next.add(name)
        queryOverrideRef.current = null
        selectedRef.current = next
        setSelected(next)
        if (allSelected) {
          setLastClicked(null)
          lastClickedRef.current = null
        } else {
          const last = list[list.length - 1]
          setLastClicked(last)
          lastClickedRef.current = last
        }
      }, [])

      const persistGroups = useCallback(async (folderPath, groups) => {
        if (!folderPath) return false
        try {
          await api('/groups', { body: { folder: folderPath, groups } })
          return true
        } catch (error) {
          notify(error.message || String(error), 'error')
          return false
        }
      }, [notify])

      const commitGroups = useCallback((rawGroups, visible = true) => {
        const base = plainImagesRef.current.length ? plainImagesRef.current : imagesRef.current
        const loaded = orderImagesForGroups(base, rawGroups)
        setImages(loaded.images)
        imagesRef.current = loaded.images
        setSimilarGroups(loaded.groups)
        similarGroupsRef.current = loaded.groups
        const show = visible === true && loaded.groups.length > 0
        setGroupsVisible(show)
        groupsVisibleRef.current = show
        return loaded
      }, [])

      const resetLayoutForGrouping = useCallback(() => {
        pendingZoomRef.current = null
        placeholderRef.current = 0
        setPlaceholder(0)
        placeholderSectionRef.current = 0
        setPlaceholderSection(0)
        singleOffsetRef.current = null
        setSingleOffsetX(null)
        doubleClickBaseRef.current = null
      }, [])

      const applyGroupingResult = useCallback((result) => {
        const base = plainImagesRef.current.length ? plainImagesRef.current : imagesRef.current
        if (!base.length) return
        const incoming = normalizeGroupsForImages(result.groups, base)
        const selectedNames = selectedRef.current
        const loaded = commitGroups(incoming, true)
        const firstSelected = loaded.images.find((item) => selectedNames.has(item.name))
        pendingGroupFocusRef.current = firstSelected ? { name: firstSelected.name } : { top: 0 }
        resetLayoutForGrouping()
        setGroupAssignMode(false)
        setLastClicked(null)
        lastClickedRef.current = null
        loader.invalidateNames(selectedNames)
        void persistGroups(result.folder || folderRef.current, loaded.groups)
        notify(tr('相似图片分组完成：共 {count} 组。', { count: loaded.groups.length }), 'info')
      }, [commitGroups, loader, notify, persistGroups, resetLayoutForGrouping])

      const startGrouping = useCallback(async (tierId = 'standard') => {
        const allImages = plainImagesRef.current.length ? plainImagesRef.current : imagesRef.current
        if (allImages.length === 0) { notify(tr('请先打开包含图片的文件夹。'), 'info'); return }
        if (jobRef.current || startingJobRef.current) { notify(tr('已有任务正在进行，请稍候。'), 'info'); return }
        const id = validGroupingTier(tierId)
        const params = normalizeGroupingTiers(prefsRef.current.groupingTiers)[id]
        updatePrefs({ groupingTier: id })
        const payload = { folder: folderRef.current, total: allImages.length, ...params }
        setGroupingOpen(true)
        const ok = await startJob('grouping', payload)
        if (!ok) setGroupingOpen(false)
      }, [notify, startJob, updatePrefs])

      const startFaceGrouping = useCallback(async () => {
        const allImages = plainImagesRef.current.length ? plainImagesRef.current : imagesRef.current
        if (allImages.length === 0) { notify(tr('请先打开包含图片的文件夹。'), 'info'); return }
        if (jobRef.current || startingJobRef.current) { notify(tr('已有任务正在进行，请稍候。'), 'info'); return }
        const params = normalizeFaceGrouping(prefsRef.current.faceGrouping)
        setModal(null)
        setFaceProgressOpen(true)
        const ok = await startJob('face-grouping', { folder: folderRef.current, total: allImages.length, params })
        if (!ok) setFaceProgressOpen(false)
      }, [notify, startJob])

      const cancelGroupView = useCallback(() => {
        const plain = plainImagesRef.current.length ? plainImagesRef.current : imagesRef.current
        setImages(plain)
        imagesRef.current = plain
        setGroupsVisible(false)
        groupsVisibleRef.current = false
        setGroupAssignMode(false)
        pendingGroupFocusRef.current = { top: 0 }
        resetLayoutForGrouping()
      }, [resetLayoutForGrouping])

      const showSavedGroups = useCallback(async () => {
        if (!folderRef.current) return
        try {
          const data = await api('/groups?folder=' + encodeURIComponent(folderRef.current))
          const base = plainImagesRef.current.length ? plainImagesRef.current : imagesRef.current
          const loaded = commitGroups(data.groups || [], true)
          const savedAiSelection = Array.isArray(data.AiSelectPhoto) ? data.AiSelectPhoto : []
          setAiSelectPhoto(savedAiSelection)
          aiSelectPhotoRef.current = savedAiSelection
          const savedFaceGroups = data.FaceGroups || null
          setFaceGroups(savedFaceGroups)
          faceGroupsRef.current = savedFaceGroups
          if (loaded.groups.length === 0) { notify(tr('没有可显示的分组。'), 'info'); return }
          setGroupAssignMode(false)
          pendingGroupFocusRef.current = { top: 0 }
          resetLayoutForGrouping()
        } catch (error) { notify(error.message || String(error), 'error') }
      }, [commitGroups, notify, resetLayoutForGrouping])

      const applyManualGroups = useCallback((nextGroups, focusName) => {
        const loaded = commitGroups(nextGroups, true)
        pendingGroupFocusRef.current = focusName ? { name: focusName } : { top: 0 }
        resetLayoutForGrouping()
        void persistGroups(folderRef.current, loaded.groups)
        return loaded
      }, [commitGroups, persistGroups, resetLayoutForGrouping])

      const createGroupFromSelection = useCallback(() => {
        const selectedSet = selectedRef.current
        if (selectedSet.size === 0) return
        const base = plainImagesRef.current.length ? plainImagesRef.current : imagesRef.current
        const selectedNames = imagesRef.current.filter((item) => selectedSet.has(item.name)).map((item) => item.name)
        if (selectedNames.length === 0) return
        const remaining = normalizeGroupsForImages(similarGroupsRef.current, base)
          .map((names) => names.filter((name) => !selectedSet.has(name)))
          .filter((names) => names.length > 0)
        applyManualGroups(remaining.concat([selectedNames]), selectedNames[0])
        clearSelection()
        setGroupAssignMode(false)
        notify(tr('已创建新分组（{count} 张）。', { count: selectedNames.length }), 'info')
      }, [applyManualGroups, clearSelection, notify])

      const assignSelectionToGroup = useCallback((groupIndex) => {
        const selectedSet = selectedRef.current
        const base = plainImagesRef.current.length ? plainImagesRef.current : imagesRef.current
        const normalized = normalizeGroupsForImages(similarGroupsRef.current, base)
        if (!normalized[groupIndex] || selectedSet.size === 0) return
        const selectedNames = imagesRef.current.filter((item) => selectedSet.has(item.name)).map((item) => item.name)
        if (selectedNames.length === 0) return
        const next = normalized.map((names) => names.filter((name) => !selectedSet.has(name)))
        next[groupIndex] = Array.from(new Set([...(next[groupIndex] || []), ...selectedNames]))
        const compact = next.filter((names) => names.length > 0)
        applyManualGroups(compact, selectedNames[0])
        clearSelection()
        setGroupAssignMode(false)
        notify(tr('已将 {count} 张图片移到目标组。', { count: selectedNames.length }), 'info')
      }, [applyManualGroups, clearSelection, notify])

      useEffect(() => {
        if (selected.size === 0 && groupAssignMode) setGroupAssignMode(false)
      }, [selected.size, groupAssignMode])

      useEffect(() => {
        if (job && job.type === 'grouping') setGroupingOpen(true)
      }, [job && job.id])

      useEffect(() => {
        if (job && job.type === 'ai-selection') setAiProgressOpen(true)
      }, [job && job.id])

      useEffect(() => {
        if (job && job.type === 'face-grouping') setFaceProgressOpen(true)
      }, [job && job.id])

      useEffect(() => {
        const current = job
        if (!current || current.status !== 'running') return undefined
        const id = current.id
        let stopped = false
        let failures = 0
        const tick = async () => {
          try {
            const data = await api('/job?id=' + encodeURIComponent(id))
            if (stopped) return
            failures = 0
            if (data.job && data.job.id === id) {
              jobRef.current = data.job
              setJob(data.job)
            }
          } catch (error) {
            if (stopped) return
            failures += 1
            if (failures === 5) notify(tr('无法获取任务状态，正在重试…'), 'info')
          }
        }
        const timer = setInterval(tick, 300)
        return () => { stopped = true; clearInterval(timer) }
      }, [job && job.id, job && job.status])

      useEffect(() => {
        const current = job
        if (!current || current.status === 'running') return
        if (handledJobRef.current === current.id) return
        handledJobRef.current = current.id
        const clearTransferSelection = () => {
          const next = new Set()
          setSelected(next)
          selectedRef.current = next
          setLastClicked(null)
          lastClickedRef.current = null
          queryOverrideRef.current = ''
          setNameQuery('')
        }
        const finish = async () => {
          if (current.type === 'grouping') {
            jobRef.current = null
            setJob(null)
            setGroupingOpen(false)
            if (current.status === 'cancelled') {
              notify(tr('已取消相似图片分组。'), 'info')
              return
            }
            if (current.status === 'error') {
              setOutcome({ kind: current.type, error: current.error || tr('相似图片分组失败') })
              return
            }
            const result = current.result || {}
            if (result.folder && result.folder !== folderRef.current) {
              notify(tr('分组已结束，但当前文件夹已改变。'), 'info')
              return
            }
            applyGroupingResult(result)
            if (Array.isArray(result.failed) && result.failed.length > 0) {
              notify(tr('有 {count} 张图片读取失败，已各自单独分组。', { count: result.failed.length }), 'info')
            }
            return
          }
          if (current.type === 'face-grouping') {
            jobRef.current = null
            setJob(null)
            setFaceProgressOpen(false)
            if (current.status === 'cancelled') {
              notify(tr('已取消人物分组。'), 'info')
              return
            }
            if (current.status === 'error') {
              setOutcome({ kind: current.type, error: current.error || tr('人物分组失败') })
              return
            }
            const result = current.result || {}
            if (result.folder && result.folder !== folderRef.current) {
              notify(tr('人物分组已结束，但当前文件夹已改变。'), 'info')
              return
            }
            setFaceGroups(result)
            faceGroupsRef.current = result
            const peopleCount = Array.isArray(result.groups) ? result.groups.length : 0
            notify(tr('人物分组完成：发现 {count} 位人物。', { count: peopleCount }), 'info')
            return
          }
          if (current.type === 'ai-selection') {
            jobRef.current = null
            setJob(null)
            setAiProgressOpen(false)
            setGroupAssignMode(false)
            if (current.status === 'cancelled') {
              notify(tr('已取消自动选片。'), 'info')
              return
            }
            if (current.status === 'error') {
              setOutcome({ kind: current.type, error: current.error || tr('自动选片失败') })
              return
            }
            const result = current.result || {}
            if (result.folder && result.folder !== folderRef.current) {
              notify(tr('自动选片已结束，但当前文件夹已改变。'), 'info')
              return
            }
            applyAiSelection(result.selected)
            setOutcome({ kind: current.type, result })
            return
          }
          if (current.status === 'cancelled') {
            const result = current.result || null
            const succeeded = Number(result && (result.succeeded ?? result.count) || 0)
            if (result && ((result.kind === 'transfer' && result.operation === 'move') || result.kind === 'recycle') && succeeded > 0) {
              await refreshFolder()
            }
            jobRef.current = null
            setJob(null)
            setOutcome({ kind: current.type, result: result || undefined, cancelled: true })
            return
          }
          if (current.status === 'error') {
            jobRef.current = null
            setJob(null)
            setOutcome({ kind: current.type, error: current.error || tr('任务失败') })
            return
          }
          const result = current.result || {}
          const succeeded = Number(result.succeeded ?? result.count ?? 0)
          if ((result.kind === 'transfer' && result.operation === 'move') || result.kind === 'recycle') {
            if (succeeded > 0) await refreshFolder()
          } else if (result.kind === 'transfer' && succeeded > 0) {
            clearTransferSelection()
          }
          jobRef.current = null
          setJob(null)
          setOutcome({ kind: current.type, result })
        }
        void finish()
      }, [job, notify, refreshFolder, applyGroupingResult, applyAiSelection])

      useEffect(() => {
        let stopped = false
        api('/jobs').then((data) => {
          if (stopped || jobRef.current) return
          const running = (data.jobs || []).find((item) => item.status === 'running' || item.cancelling)
          if (running) {
            jobRef.current = running
            setJob(running)
          }
        }).catch(() => {})
        return () => { stopped = true }
      }, [])

      useEffect(() => {
        const el = gridRef.current
        if (!el) return undefined
        const sync = () => {
          const w = el.clientWidth
          const h = el.clientHeight
          setViewport((prev) => (prev.w === w && prev.h === h ? prev : { ...prev, w, h }))
        }
        sync()
        if (typeof ResizeObserver !== 'undefined') {
          const observer = new ResizeObserver(sync)
          observer.observe(el)
          return () => observer.disconnect()
        }
        window.addEventListener('resize', sync)
        return () => window.removeEventListener('resize', sync)
      }, [])

      const onGridScroll = useCallback((event) => {
        const el = event.currentTarget
        scrollTopRef.current = el.scrollTop
        setViewport((prev) => (prev.scrollTop === el.scrollTop && prev.scrollLeft === el.scrollLeft ? prev : { ...prev, scrollTop: el.scrollTop, scrollLeft: el.scrollLeft }))
      }, [])

      useLayoutEffect(() => {
        const inner = innerRef.current
        if (!inner) return
        const left = inner.offsetLeft
        const top = inner.offsetTop
        setInnerOffset((prev) => (prev.left === left && prev.top === top ? prev : { left, top }))
      }, [images, zoomIndex, placeholder, viewport.w, viewport.h, similarGroups, groupsVisible])

      useLayoutEffect(() => {
        const el = gridRef.current
        if (!el) return
        const layout = buildGridLayout(zoomIndex, el.clientWidth, images, layoutGroups, placeholder, singleOffsetX, placeholderSection)
        const maxTop = Math.max(0, layout.contentHeight - el.clientHeight)
        const maxLeft = Math.max(0, layout.contentWidth - el.clientWidth)
        const top = Math.min(el.scrollTop, maxTop)
        const left = Math.min(el.scrollLeft, maxLeft)
        if (el.scrollTop !== top) el.scrollTop = top
        if (el.scrollLeft !== left) el.scrollLeft = left
        scrollTopRef.current = top
        setViewport((prev) => (prev.scrollTop === top && prev.scrollLeft === left ? prev : { ...prev, scrollTop: top, scrollLeft: left }))
      }, [images, zoomIndex, placeholder, placeholderSection, singleOffsetX, viewport.w, viewport.h, similarGroups, groupsVisible])

      useLayoutEffect(() => {
        const pending = pendingGroupFocusRef.current
        if (!pending) return
        const el = gridRef.current
        if (!el) { pendingGroupFocusRef.current = null; return }
        pendingGroupFocusRef.current = null
        if (images.length === 0) return
        let targetTop = 0
        if (pending.name) {
          const layout = buildGridLayout(zoomIndex, el.clientWidth, images, layoutGroups, placeholder, singleOffsetX, placeholderSection)
          const targetIndex = images.findIndex((item) => item.name === pending.name)
          const position = targetIndex >= 0 ? layout.positions[targetIndex] : null
          if (position) targetTop = Math.max(0, position.top - 8)
          targetTop = Math.min(targetTop, Math.max(0, layout.contentHeight - el.clientHeight))
        }
        el.scrollTop = targetTop
        scrollTopRef.current = el.scrollTop
        setViewport((prev) => (prev.scrollTop === el.scrollTop ? prev : { ...prev, scrollTop: el.scrollTop }))
      }, [images, zoomIndex, placeholder, placeholderSection, singleOffsetX, viewport.w, viewport.h, similarGroups, groupsVisible])

      const zoomToIndex = useCallback((targetIndex, anchor) => {
        const el = gridRef.current
        if (!el || images.length === 0) return false
        const next = clamp(targetIndex, 0, ZOOM_LEVELS.length - 1)
        if (next === zoomIndex) return false
        const bounds = el.getBoundingClientRect()
        const point = anchor ? { x: anchor.x - bounds.left, y: anchor.y - bounds.top } : { x: el.clientWidth / 2, y: el.clientHeight / 2 }
        const mouse = { x: clamp(point.x, 0, el.clientWidth), y: clamp(point.y, 0, el.clientHeight) }
        const oldPlaceholder = placeholderRef.current
        const oldLayout = buildGridLayout(zoomIndex, el.clientWidth, images, layoutGroupsRef.current, oldPlaceholder, singleOffsetRef.current, placeholderSectionRef.current)
        const oldTile = Math.max(1, oldLayout.tile)
        const innerLeft = innerOffsetRef.current.left
        const innerTop = innerOffsetRef.current.top
        const newCols = zoomColumns(next)
        const newBase = tileMetrics(next, el.clientWidth, images.length, 0)
        const newTile = Math.max(1, newBase.tile)
        const contentX = el.scrollLeft + mouse.x - innerLeft
        const contentY = el.scrollTop + mouse.y - innerTop
        const hit = layoutHitTest(oldLayout, contentX, contentY)
        let newPlaceholder = 0
        let targetTop = 0
        let targetLeft = 0
        let nextSingleOffset = null
        let newPlaceholderSection = 0
        if (hit) {
          const offsetRatio = clamp((contentY - hit.section.tileTop - hit.row * oldTile) / oldTile, 0, 1)
          if (newCols === 1) {
            // 单列：把锚点图片所在行对齐到鼠标纵坐标；水平方向保持鼠标在图片内的相对位置。
            newPlaceholder = 0
            newPlaceholderSection = hit.sectionIndex
            const oldRelativeX = clamp(contentX - oldLayout.offsetX - hit.col * oldTile, 0, oldTile)
            const scaledRelativeX = oldRelativeX * (newTile / oldTile)
            if (newTile <= el.clientWidth) {
              nextSingleOffset = clamp(mouse.x - innerLeft - scaledRelativeX, 0, el.clientWidth - newTile)
              targetLeft = 0
            } else {
              nextSingleOffset = 0
              targetLeft = innerLeft + scaledRelativeX - mouse.x
            }
          } else {
            // 多列：只在锚点图片所在组的前面补 0..newCols-1 个空占位格，把该图片推到鼠标所在列；其他组不动。
            const desiredCol = clamp(Math.floor((mouse.x - innerLeft) / newTile), 0, newCols - 1)
            newPlaceholder = ((desiredCol - hit.localIndex) % newCols + newCols) % newCols
            newPlaceholderSection = hit.sectionIndex
            targetLeft = 0
            nextSingleOffset = null
          }
          const newLayout = buildGridLayout(next, el.clientWidth, images, layoutGroupsRef.current, newPlaceholder, nextSingleOffset, newPlaceholderSection)
          const position = newLayout.positions[hit.index]
          targetTop = position ? innerTop + position.top + offsetRatio * newTile - mouse.y : 0
          if (el.scrollTop === 0 && targetTop < 0) targetTop = 0
        } else {
          // 鼠标落在组头、占位格或图片外时，按滚动比例留在附近位置。
          const oldMax = Math.max(0, oldLayout.contentHeight - el.clientHeight)
          const ratio = oldMax > 0 ? clamp(el.scrollTop / oldMax, 0, 1) : 0
          const newLayout = buildGridLayout(next, el.clientWidth, images, layoutGroupsRef.current, 0, null, 0)
          newPlaceholder = 0
          newPlaceholderSection = 0
          nextSingleOffset = null
          targetTop = ratio * Math.max(0, newLayout.contentHeight - el.clientHeight)
        }
        pendingZoomRef.current = { placeholder: newPlaceholder, placeholderSection: newPlaceholderSection, scrollTop: targetTop, scrollLeft: targetLeft, singleOffset: nextSingleOffset }
        if (newCols !== 1) doubleClickBaseRef.current = null
        placeholderRef.current = newPlaceholder
        placeholderSectionRef.current = newPlaceholderSection
        singleOffsetRef.current = nextSingleOffset
        setPlaceholder(newPlaceholder)
        setPlaceholderSection(newPlaceholderSection)
        setSingleOffsetX(nextSingleOffset)
        setZoomIndex(next)
        updatePrefs({ zoomIndex: next })
        return true
      }, [images, similarGroups, groupsVisible, updatePrefs, zoomIndex])

      const zoomAt = useCallback((delta, anchor) => {
        zoomToIndex(clamp(zoomIndex + delta, 0, ZOOM_LEVELS.length - 1), anchor)
      }, [zoomIndex, zoomToIndex])

      const handleTileDoubleClick = useCallback((index, event) => {
        const anchor = event ? { x: event.clientX, y: event.clientY } : null
        const cols = zoomColumns(zoomIndex)
        if (cols === 1 && doubleClickBaseRef.current !== null) {
          const target = doubleClickBaseRef.current
          doubleClickBaseRef.current = null
          zoomToIndex(target, anchor)
          return
        }
        if (cols === 1 && zoomIndex === SINGLE_COLUMN_ZOOM_INDEX) return
        doubleClickBaseRef.current = zoomIndex
        zoomToIndex(SINGLE_COLUMN_ZOOM_INDEX, anchor)
      }, [zoomIndex, zoomToIndex])

      useLayoutEffect(() => {
        const pending = pendingZoomRef.current
        if (!pending) return
        const el = gridRef.current
        if (!el) { pendingZoomRef.current = null; return }
        pendingZoomRef.current = null
        if (images.length === 0) return
        const layout = buildGridLayout(zoomIndex, el.clientWidth, images, layoutGroups, pending.placeholder, pending.singleOffset, pending.placeholderSection)
        const maxTop = Math.max(0, layout.contentHeight - el.clientHeight)
        const maxLeft = Math.max(0, layout.contentWidth - el.clientWidth)
        el.scrollTop = clamp(pending.scrollTop, 0, maxTop)
        el.scrollLeft = clamp(pending.scrollLeft, 0, maxLeft)
        scrollTopRef.current = el.scrollTop
        setViewport((prev) => ({ ...prev, scrollTop: el.scrollTop, scrollLeft: el.scrollLeft }))
      }, [zoomIndex, placeholder, placeholderSection, singleOffsetX, images, similarGroups, groupsVisible])

      useEffect(() => {
        const el = gridRef.current
        if (!el) return undefined
        const onWheel = (event) => {
          if (event.ctrlKey || event.metaKey) {
            event.preventDefault()
            zoomAt(event.deltaY < 0 ? 1 : -1, { x: event.clientX, y: event.clientY })
            return
          }
          if (!event.deltaY || images.length === 0) return
          if (event.deltaY < 0 && el.scrollTop === 0 && placeholderRef.current > 0) {
            event.preventDefault()
            placeholderRef.current = 0
            placeholderSectionRef.current = 0
            setPlaceholder(0)
            setPlaceholderSection(0)
            return
          }
          const layout = buildGridLayout(zoomIndex, el.clientWidth, images, layoutGroupsRef.current, placeholderRef.current, singleOffsetRef.current, placeholderSectionRef.current)
          const baseAmount = wheelScrollDelta(el.clientHeight, layout.tile, event.deltaY, event.deltaMode)
          if (!baseAmount) return
          let nextScrollTop = el.scrollTop + baseAmount
          const fineGrained = event.deltaMode === 0 && Math.abs(event.deltaY) < 50
          if (layout.grouped && el.clientHeight > layout.tile && !fineGrained) {
            const rowTarget = groupedWheelScrollTop(layout, el.scrollTop, el.clientHeight, event.deltaY)
            if (rowTarget !== null) nextScrollTop = rowTarget
          }
          event.preventDefault()
          el.scrollTop = clamp(nextScrollTop, 0, Math.max(0, layout.contentHeight - el.clientHeight))
          scrollTopRef.current = el.scrollTop
          setViewport((prev) => (prev.scrollTop === el.scrollTop ? prev : { ...prev, scrollTop: el.scrollTop }))
        }
        el.addEventListener('wheel', onWheel, { passive: false })
        return () => el.removeEventListener('wheel', onWheel)
      }, [zoomAt, zoomIndex, images.length, similarGroups, groupsVisible, placeholderSection])

      const openTarget = useCallback((operation) => {
        const files = requireSelection()
        if (!files) return
        if (jobRef.current) { notify(tr('已有任务正在进行，请稍候。'), 'info'); return }
        const last = prefsRef.current.lastOutputDir
        const initial = last && !samePathText(last, folderRef.current) ? last : (parentPath(folderRef.current) || '')
        setModal({ type: 'target', operation, files, initial })
      }, [notify, requireSelection])
      const openRecycle = useCallback(() => {
        const files = requireSelection()
        if (!files) return
        if (jobRef.current) { notify(tr('已有任务正在进行，请稍候。'), 'info'); return }
        setModal({ type: 'recycle', files })
      }, [notify, requireSelection])
      const openStitch = useCallback(() => {
        const files = requireSelection()
        if (!files) return
        if (jobRef.current) { notify(tr('已有任务正在进行，请稍候。'), 'info'); return }
        setModal({ type: 'stitch', files, columns: zoomColumns(zoomIndex) })
      }, [notify, requireSelection, zoomIndex])
      const openAdjust = useCallback(() => {
        const files = requireSelection()
        if (!files) return
        if (jobRef.current) { notify(tr('已有任务正在进行，请稍候。'), 'info'); return }
        if (files.length === 1) {
          const item = imagesRef.current.find((candidate) => candidate.name === files[0])
          if (item) setModal({ type: 'single', item })
        } else setModal({ type: 'batch', files })
      }, [notify, requireSelection])
      const runTransfer = useCallback((operation, newFolder) => {
        const files = requireSelection()
        if (!files) return
        if (jobRef.current) { notify(tr('已有任务正在进行，请稍候。'), 'info'); return }
        void startJob('transfer', { folder: folderRef.current, files, operation, newFolder: !!newFolder })
      }, [notify, requireSelection, startJob])

      const handleKeyDown = (event) => {
        if (modalRef.current || groupingOpenRef.current || aiProgressOpenRef.current || faceProgressOpenRef.current) return
        const target = event.target
        const tag = target && target.tagName ? target.tagName : ''
        const editable = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (target && target.isContentEditable)
        const mod = event.ctrlKey || event.metaKey
        const key = (event.key || '').toLowerCase()
        if (event.key === 'Escape' && !editable) {
          if (groupAssignMode) { event.preventDefault(); setGroupAssignMode(false); return }
          if (selectedRef.current.size > 0) { event.preventDefault(); clearSelection() }
          return
        }
        if (mod && key === 'a' && !editable) {
          if (imagesRef.current.length > 0) { event.preventDefault(); selectAll() }
          return
        }
        if (mod && key === 's') {
          event.preventDefault()
          if (event.shiftKey) openAdjust()
          else openStitch()
          return
        }
        if (mod && !event.shiftKey && key === 'c' && !editable) {
          if (selectedRef.current.size > 0) { event.preventDefault(); openTarget('copy') }
          return
        }
        if (mod && !event.shiftKey && key === 'x' && !editable) {
          if (selectedRef.current.size > 0) { event.preventDefault(); openTarget('move') }
          return
        }
        if ((event.key === 'Delete' || event.key === 'Backspace') && !editable) {
          if (selectedRef.current.size > 0) { event.preventDefault(); openRecycle() }
        }
      }
      const onRootMouseDown = (event) => {
        const target = event.target
        const interactive = target && typeof target.closest === 'function'
          ? target.closest('button, input, select, textarea, a, label, option')
          : null
        if (interactive) return
        if (rootRef.current) rootRef.current.focus({ preventScroll: true })
      }

      const rawUnavailable = status !== null && status.ok && !(status.python && status.python.rawpy)
      const actionsDisabled = selected.size === 0 || job !== null || loadingFolder
      const groupedNames = new Set(similarGroups.flat())
      const ungroupedNames = images.filter((item) => !groupedNames.has(item.name)).map((item) => item.name)
      const hasSavedGroups = similarGroups.length > 0
      const allImagesGrouped = images.length > 0 && hasSavedGroups && ungroupedNames.length === 0
      const groupedView = groupsVisible && hasSavedGroups
      const canEditGroups = groupedView && allImagesGrouped && selected.size > 0 && job === null && !loadingFolder
      const groupingDisabled = images.length === 0 || job !== null || loadingFolder
      const groupingButtonLabel = groupedView ? tr('关闭分组') : tr('图片分组…')
      const groupingButtonTitle = groupedView
        ? tr('关闭当前分组视图；分组记录仍保留在 dsh-photo-view-and-selector-output.json 中')
        : tr('打开图片分组对话框，可选择人物分组或相似分组')
      const metrics = buildGridLayout(zoomIndex, viewport.w, images, layoutGroups, placeholder, singleOffsetX, placeholderSection)
      const fullQualityMode = metrics.cols === 1
      const layoutOverscan = Math.max(120, metrics.tile * 2)
      const loaderTaskFor = (index) => {
        const item = images[index]
        const kind = fullQualityMode ? 'image' : 'thumb'
        const edge = fullQualityMode ? 0 : prefs.previewEdge
        return {
          key: kind + '|' + folder + '|' + item.name + '|' + item.version + '|' + edge,
          kind, folder, name: item.name, version: item.version, edge, index,
          url: apiUrl(fullQualityMode ? '/image' : '/thumb', { folder, name: item.name, edge, v: item.version }),
        }
      }
      const tiles = []
      for (const visibleTile of collectVisibleTiles(metrics, viewport.scrollTop, viewport.h, layoutOverscan)) {
        const { index, left, top } = visibleTile
        if (!images[index]) continue
        const task = loaderTaskFor(index)
        const tileViewportLeft = innerOffset.left - viewport.scrollLeft + left
        const tileViewportTop = innerOffset.top - viewport.scrollTop + top
        const visibleWidth = Math.max(0, Math.min(viewport.w, tileViewportLeft + metrics.tile) - Math.max(0, tileViewportLeft))
        const visibleHeight = Math.max(0, Math.min(viewport.h, tileViewportTop + metrics.tile) - Math.max(0, tileViewportTop))
        const metaLeft = 6 + Math.max(0, -tileViewportLeft)
        const metaBottom = 6 + Math.max(0, tileViewportTop + metrics.tile - viewport.h)
        const metaMaxWidth = Math.max(0, visibleWidth - 12)
        tiles.push(h(Tile, {
          key: images[index].name, item: images[index], index, left, top,
          tile: metrics.tile, checked: selected.has(images[index].name),
          rawUnavailable, display: loader.getDisplay(task.key), onToggle: toggleIndex,
          metaLeft, metaBottom, metaMaxWidth, metaVisible: visibleWidth >= 34 && visibleHeight >= 26,
          onDoubleClick: handleTileDoubleClick,
        }))
      }
      const groupHeaders = []
      for (const visibleHeader of collectVisibleHeaders(metrics, viewport.scrollTop, viewport.h, layoutOverscan)) {
        const { section, sectionIndex } = visibleHeader
        const names = section.indexes.map((index) => images[index].name).filter(Boolean)
        const ungrouped = section.ungrouped === true
        const groupIndex = section.groupIndex
        const allSelected = !ungrouped && names.length > 0 && names.every((name) => selected.has(name))
        groupHeaders.push(h('div', {
          key: 'group-header-' + sectionIndex, className: 'pc-group-header' + (ungrouped ? ' is-ungrouped' : ''), style: {
            top: section.headerTop + 'px', left: Math.max(0, viewport.scrollLeft - innerOffset.left) + 'px',
            width: Math.max(120, viewport.w) + 'px', height: GROUP_HEADER_HEIGHT + 'px',
          },
        },
        ungrouped ? h('span', { className: 'pc-group-name' }, tr('未分组 · {count} 张', { count: names.length })) : h('label', {
          className: 'pc-group-check', title: tr(allSelected ? '取消选择这一组' : '选择这一组'),
        },
        h('input', {
          type: 'checkbox', checked: allSelected, 'aria-label': tr('选择第 {index} 组的全部图片', { index: groupIndex + 1 }),
          onChange: () => toggleGroupSelection(names),
        }),
        h('span', { className: 'pc-group-name' }, tr('第 {index} 组 共 {count} 张', { index: groupIndex + 1, count: names.length }))),
        !ungrouped && groupAssignMode ? h('button', {
          type: 'button', className: 'pc-btn small pc-group-target', disabled: selected.size === 0,
          onClick: () => assignSelectionToGroup(groupIndex),
        }, tr('到该组')) : null,
        h('span', { className: 'pc-group-rule', 'aria-hidden': 'true' })))
      }
      const gridChildren = [...groupHeaders, ...tiles]
      useEffect(() => {
        if (!folder || images.length === 0) {
          loader.setDesired([], 0)
          return
        }
        const layout = buildGridLayout(zoomIndex, viewport.w, images, layoutGroups, placeholder, singleOffsetX, placeholderSection)
        const visible = collectVisibleTiles(layout, viewport.scrollTop, viewport.h, Math.max(120, layout.tile * 2))
        const order = []
        const queued = new Set()
        for (const tile of visible) {
          if (queued.has(tile.index)) continue
          queued.add(tile.index)
          order.push(tile.index)
        }
        if (!fullQualityMode && prefs.loadAllThumbnails) {
          for (let index = 0; index < images.length; index += 1) {
            if (!queued.has(index)) { queued.add(index); order.push(index) }
          }
        }
        const tasks = order.map((index) => loaderTaskFor(index))
        const centerHit = layoutHitTest(
          layout, viewport.scrollLeft + viewport.w / 2 - innerOffset.left,
          viewport.scrollTop + viewport.h / 2 - innerOffset.top,
        )
        const focusIndex = centerHit ? centerHit.index : (visible.length > 0 ? visible[Math.floor(visible.length / 2)].index : 0)
        loader.setDesired(tasks, focusIndex)
      }, [loader, folder, images, similarGroups, groupsVisible, zoomIndex, placeholder, placeholderSection, singleOffsetX, viewport.w, viewport.h, viewport.scrollTop, viewport.scrollLeft, prefs.previewEdge, prefs.loadAllThumbnails])
      const loadSummary = loader.summary()
      const loadingDone = loadSummary.ready + loadSummary.error
      const isLoadingImages = loadSummary.active > 0 || loadSummary.queued > 0
      const loadHint = isLoadingImages
        ? tr(loadSummary.kind === 'image' ? '正在加载 {done} / {total} 张完整图片' : '正在加载 {done} / {total} 张缩略图', { done: loadingDone, total: loadSummary.total })
        : tr('Ctrl + 滚轮缩放 · 双击图片放大单列')
      const zoomText = metrics.cols === 1 ? tr('1 列 · {pct}', { pct: formatPercent(metrics.z) }) : tr('{cols} 列', { cols: metrics.cols })
      const formatFiltered = imageListingOptions(prefs).formats.length < IMAGE_FORMAT_OPTIONS.length

      let jobText = ''
      if (job) {
        const count = job.total || 0
        if (job.type === 'transfer') jobText = tr(job.title && job.title.includes('移动') ? '正在移动 {count} 个文件' : '正在复制 {count} 个文件', { count })
        else if (job.type === 'recycle') jobText = tr('正在移入回收站（{count} 个文件）', { count })
        else if (job.type === 'stitch') jobText = tr('正在拼接 {count} 张缩略图', { count })
        else if (job.type === 'batch-export') jobText = tr('正在导出 {count} 张图片', { count })
        else if (job.type === 'single-export') jobText = tr('正在导出单张图片')
        else if (job.type === 'grouping') jobText = tr('正在分析相似图片（{count} 张）', { count })
        else if (job.type === 'ai-selection') jobText = tr('正在自动选片（{count} 张）', { count })
        else jobText = tr('正在处理…')
      }
      return h('div', {
        className: 'pc-root', ref: rootRef, tabIndex: -1, onKeyDown: handleKeyDown, onMouseDown: onRootMouseDown,
      },
      h('style', null, CSS),
      h('header', { className: 'pc-header' },
        h('div', { className: 'pc-brand' },
          h('div', { className: 'pc-logo' }, h(BrandMark, { size: 22 })),
          h('div', null, h('h1', { className: 'pc-title' }, tr('选片助手')), h('div', { className: 'pc-subtitle' }, tr('浏览、勾选、整理与导出，一个工作台完成。')))),
        h('form', { className: 'pc-pathform', onSubmit: (event) => { event.preventDefault(); void openFolder(pathInput, { resetView: true }) } },
          h('label', { className: 'pc-sr', htmlFor: 'pc-folder-path' }, tr('图片文件夹路径')),
          h('input', {
            id: 'pc-folder-path', className: 'pc-input', value: pathInput, spellCheck: false, autoComplete: 'off',
            placeholder: tr('例如 D:\\Photos\\旅行 或 /home/me/photos'), 'aria-label': tr('图片文件夹路径'),
            title: tr('粘贴或输入图片文件夹路径，按 Enter 开始读取'),
            onChange: (event) => setPathInput(event.target.value),
            onKeyDown: (event) => {
              if (event.key === 'Enter' && !(event.nativeEvent && event.nativeEvent.isComposing)) {
                event.preventDefault()
                void openFolder(pathInput, { resetView: true })
              }
            },
          }),
          h('button', { type: 'button', className: 'pc-btn', disabled: loadingFolder, title: tr('选择图片文件夹'), onClick: pickMainFolder }, icon('folder', 15), tr('选择文件夹…'))),
        h('div', { className: 'pc-headmeta' },
          h('span', { className: 'pc-status', title: status && !status.ok ? status.error : rawUnavailable ? tr('未安装 rawpy：RAW 图片无法解码，普通图片可正常使用。') : tr('图像服务就绪') },
            h('span', { className: 'pc-dot' + (status === null ? ' idle' : status.ok ? (rawUnavailable ? ' warn' : '') : ' bad') }),
            status === null ? tr('正在处理…') : status.ok ? (rawUnavailable ? tr('普通图片可用 · RAW 未启用') : tr('图像服务就绪')) : tr('环境未就绪')),
          h('button', { type: 'button', className: 'pc-icon-btn', title: tr('打开设置'), 'aria-label': tr('打开设置'), onClick: () => setModal({ type: 'settings' }) }, icon('settings', 17)))),
      loadError ? h('div', { className: 'pc-banner error', role: 'alert' },
        icon('warning', 17), h('div', { className: 'pc-banner-text' }, loadError),
        h('button', { type: 'button', className: 'pc-icon-btn', 'aria-label': tr('关闭'), onClick: () => setLoadError('') }, icon('close', 15))) : null,
      status && !status.ok ? h('div', { className: 'pc-banner warn', role: 'status' },
        icon('warning', 17),
        h('div', { className: 'pc-banner-text' }, tr('未找到 Python 或 Pillow。请安装 Python 3.10+ 与 Pillow，或在插件配置里设置 pythonPath。')),
        h('button', { type: 'button', className: 'pc-btn small', disabled: statusLoading, title: tr('重新检测 Python/Pillow/rawpy 环境'), onClick: () => { void refreshStatus(true) } }, icon('refresh', 14), tr('重新检测')),
        h('button', { type: 'button', className: 'pc-btn small', title: tr('打开设置'), onClick: () => setModal({ type: 'settings' }) }, tr('设置'))) : null,
      rawUnavailable ? h('div', { className: 'pc-banner warn', role: 'status' },
        icon('warning', 17),
        h('div', { className: 'pc-banner-text' }, tr('未安装 rawpy：RAW 图片无法解码，普通图片可正常使用。')),
        h('button', { type: 'button', className: 'pc-btn small', title: tr('打开设置'), onClick: () => setModal({ type: 'settings' }) }, tr('设置'))) : null,
      h('section', { className: 'pc-toolbar', 'aria-label': tr('选片助手') },
        h('div', { className: 'pc-toolrow pc-matchrow' },
          h('form', { className: 'pc-match pc-group', onSubmit: (event) => { event.preventDefault(); void submitMatch() } },
            h('input', {
              className: 'pc-input', value: nameQuery, spellCheck: false,
              placeholder: tr('按文件名匹配，多个用逗号分隔'), 'aria-label': tr('按文件名匹配，多个用逗号分隔'),
              onChange: (event) => { queryOverrideRef.current = null; setNameQuery(event.target.value) },
            }),
            h('button', { type: 'submit', className: 'pc-btn', title: tr('按文件名匹配 (Enter)'), 'aria-keyshortcuts': 'Enter' }, icon('search', 15), tr('匹配'), h('kbd', { className: 'pc-key' }, 'Enter'))),
          h('div', { className: 'pc-group' },
            h('button', { type: 'button', className: 'pc-btn small', title: tr('全选 (Ctrl+A)'), 'aria-keyshortcuts': 'Control+A', disabled: images.length === 0, onClick: selectAll }, tr('全选'), h('kbd', { className: 'pc-key' }, 'Ctrl+A')),
            h('button', { type: 'button', className: 'pc-btn small', title: tr('全不选 (Esc)'), 'aria-keyshortcuts': 'Escape', disabled: selected.size === 0, onClick: clearSelection }, tr('全不选'), h('kbd', { className: 'pc-key' }, 'Esc')),
            h('button', {
              type: 'button', className: 'pc-btn small', title: groupingButtonTitle, disabled: groupingDisabled,
              onClick: () => {
                if (groupedView) cancelGroupView()
                else { setModal({ type: 'grouping' }); void refreshFaceStatus() }
              },
            }, icon('group', 14), groupingButtonLabel),
            h('button', {
              type: 'button', className: 'pc-btn small', title: tr('使用 DeepSeek Flash 自动对比并选出最佳图片'),
              disabled: images.length === 0 || job !== null || loadingFolder,
              onClick: () => setModal({ type: 'ai-selection' }),
            }, icon('sparkles', 14), tr('自动选片'))),
          h('span', { className: 'pc-count', 'aria-live': 'polite' },
            selected.size > 0
              ? h('strong', null, tr('已选 {count} / {total} 张', { count: selected.size, total: images.length }))
              : tr('共 {total} 张 · 普通 {common} · RAW {raw}', { total: images.length, common: counts.common || 0, raw: counts.raw || 0 })),
          h('div', { className: 'pc-zoom' },
            h('button', { type: 'button', className: 'pc-icon-btn', title: tr('增加列数（缩小）') + ' · Ctrl+滚轮', 'aria-label': tr('增加列数（缩小）'), disabled: images.length === 0 || zoomIndex === 0, onClick: () => zoomAt(-1, null) }, icon('minus', 17)),
            h('span', { className: 'pc-zoom-label', title: tr('Ctrl + 滚轮缩放 · 双击图片放大单列') }, zoomText),
            h('button', { type: 'button', className: 'pc-icon-btn', title: tr('减少列数（放大）') + ' · Ctrl+滚轮', 'aria-label': tr('减少列数（放大）'), disabled: images.length === 0 || zoomIndex === ZOOM_LEVELS.length - 1, onClick: () => zoomAt(1, null) }, icon('plus', 17)))),
        h('div', { className: 'pc-toolrow pc-actionrow' },
          h('div', { className: 'pc-group pc-actiongroup' },
            h('button', { type: 'button', className: 'pc-btn small', disabled: actionsDisabled, title: tr('复制到新筛选（新建 当前文件夹名_筛选_XX 文件夹）'), onClick: () => runTransfer('copy', true) }, icon('copy', 14), tr('复制到新筛选')),
            h('button', { type: 'button', className: 'pc-btn small', disabled: actionsDisabled, title: tr('复制到文件夹') + ' (Ctrl+C)', 'aria-keyshortcuts': 'Control+C', onClick: () => openTarget('copy') }, icon('copy', 14), tr('复制到文件夹'), h('kbd', { className: 'pc-key' }, 'Ctrl+C')),
            h('button', { type: 'button', className: 'pc-btn small', disabled: actionsDisabled, title: tr('移动到新筛选（新建 当前文件夹名_筛选_XX 文件夹）'), onClick: () => runTransfer('move', true) }, icon('move', 14), tr('移动到新筛选')),
            h('button', { type: 'button', className: 'pc-btn small', disabled: actionsDisabled, title: tr('移动到文件夹') + ' (Ctrl+X)', 'aria-keyshortcuts': 'Control+X', onClick: () => openTarget('move') }, icon('move', 14), tr('移动到文件夹'), h('kbd', { className: 'pc-key' }, 'Ctrl+X')),
            h('button', { type: 'button', className: 'pc-btn small', disabled: !canEditGroups, title: tr('将选中图片移到新建的分组（放到最下方）'), onClick: createGroupFromSelection }, icon('group', 14), tr('分组到新组')),
            h('button', {
              type: 'button', className: 'pc-btn small' + (groupAssignMode ? ' primary' : ''), disabled: !canEditGroups,
              title: tr(groupAssignMode ? '点击取消选择目标分组' : '选择后在目标分组横线处点击「到该组」'),
              onClick: () => setGroupAssignMode((value) => !value),
            }, icon('group', 14), tr('分组到指定组')),
            h('button', { type: 'button', className: 'pc-btn small danger', disabled: actionsDisabled, title: tr('移入回收站') + ' (Delete / Backspace)', 'aria-keyshortcuts': 'Delete Backspace', onClick: openRecycle }, icon('trash', 14), tr('移入回收站'), h('kbd', { className: 'pc-key' }, 'Del')),
            h('button', { type: 'button', className: 'pc-btn small', disabled: actionsDisabled, title: tr('拼接缩略图') + ' (Ctrl+S)', 'aria-keyshortcuts': 'Control+S', onClick: openStitch }, icon('stitch', 14), tr('拼接缩略图'), h('kbd', { className: 'pc-key' }, 'Ctrl+S')),
            h('button', { type: 'button', className: 'pc-btn small', disabled: actionsDisabled, title: tr('图片调整导出') + ' (Ctrl+Shift+S)', 'aria-keyshortcuts': 'Control+Shift+S', onClick: openAdjust }, icon('export', 14), tr('图片调整导出'), h('kbd', { className: 'pc-key' }, 'Ctrl+Shift+S'))))),
      job ? h('div', { className: 'pc-jobbar', role: 'status' },
        h('span', { className: 'pc-jobtext', title: jobText }, jobText),
        h('div', { className: 'pc-progress' + (job.total ? '' : ' indeterminate'), role: 'progressbar', 'aria-valuemin': 0, 'aria-valuemax': job.total || 100, 'aria-valuenow': job.total ? job.progress : undefined },
          h('span', { style: { width: job.total ? clamp(job.progress / Math.max(1, job.total), 0, 1) * 100 + '%' : '35%' } })),
        h('span', { className: 'pc-jobnum' }, job.total ? job.progress + ' / ' + job.total : tr('正在处理…')),
        h('button', { type: 'button', className: 'pc-btn small', title: tr('取消当前任务'), disabled: job.cancelling === true, onClick: cancelJob }, job.cancelling ? tr('正在取消…') : tr('取消任务'))) : null,
      h('div', { className: 'pc-grid-wrap' },
        h('div', { className: 'pc-grid', ref: gridRef, onScroll: onGridScroll, 'aria-label': tr('选片助手') },
          images.length > 0 && viewport.w > 0 ? h('div', { className: 'pc-grid-inner', ref: innerRef, style: { width: metrics.contentWidth + 'px', height: metrics.contentHeight + 'px' } }, ...gridChildren) : null,
          !folder && !loadingFolder ? h('div', { className: 'pc-empty' },
            h('div', { className: 'pc-empty-mark' }, h(BrandMark, { size: 30 })),
            h('div', { className: 'pc-empty-title' }, tr('还没有打开图片文件夹')),
            h('div', { className: 'pc-empty-hint' }, tr('在上方粘贴或选择图片文件夹，按 Enter 开始读取。'))) : null,
          folder && !loadingFolder && images.length === 0 ? h('div', { className: 'pc-empty' },
            h('div', { className: 'pc-empty-title' }, tr(formatFiltered ? '当前格式筛选下没有图片' : '此文件夹没有受支持的图片')),
            h('div', { className: 'pc-empty-hint' }, tr(formatFiltered
              ? '请调整全局设置中的“文件格式”勾选。'
              : '支持 JPG、PNG、BMP、GIF、TIFF、WEBP 与常见 RAW 格式。'))) : null,
          loadingFolder ? h('div', { className: 'pc-empty' }, h('span', { className: 'pc-tile-loading' }), h('div', { className: 'pc-empty-title' }, tr('正在读取文件夹…'))) : null),
        images.length > 0 ? h('div', { className: 'pc-grid-hint' }, loadHint) : null),
      modal && modal.type === 'settings' ? h(SettingsDialog, {
        prefs, status, onClose: () => setModal(null),
        onSave: (patch) => {
          const previous = prefsRef.current
          const previousFormats = normalizeImageFormats(previous.imageFormats)
          const changed = normalizeImageSort(patch.imageSort) !== normalizeImageSort(previous.imageSort)
            || IMAGE_FORMAT_OPTIONS.some((option) => patch.imageFormats[option.id] !== previousFormats[option.id])
          updatePrefs(patch)
          setModal(null)
          if (changed && folderRef.current) void refreshFolder()
        },
        onRefreshStatus: refreshStatus,
      }) : null,
      modal && modal.type === 'grouping' ? h(GroupingDialog, {
        folder: folderRef.current,
        imageCount: plainImagesRef.current.length ? plainImagesRef.current.length : images.length,
        savedGroupCount: similarGroups.length,
        selectedTier: prefs.groupingTier,
        tiers: prefs.groupingTiers,
        faceResult: faceGroups,
        faceStatus,
        faceParams: prefs.faceGrouping,
        onClose: () => setModal(null),
        onUseSaved: async () => { setModal(null); await showSavedGroups() },
        onRegroup: async (tierId) => { setModal(null); await startGrouping(tierId) },
        onStartPeople: startFaceGrouping,
        onSelectPerson: selectPersonPhotos,
        onOpenSettings: () => setModal({ type: 'settings' }),
      }) : null,
      modal && modal.type === 'target' ? h(TargetFolderDialog, {
        operation: modal.operation, files: modal.files, initial: modal.initial, sourceFolder: folderRef.current,
        onClose: () => setModal(null), onPickDirectory: pickDirectory,
        onStart: async (destination) => {
          const current = modalRef.current
          if (!current || current.type !== 'target') return false
          const ok = await startJob('transfer', { folder: folderRef.current, files: current.files, operation: current.operation, newFolder: false, destination })
          if (ok) updatePrefs({ lastOutputDir: destination })
          return ok
        },
      }) : null,
      modal && modal.type === 'recycle' ? h(RecycleConfirmDialog, {
        files: modal.files, onClose: () => setModal(null),
        onConfirm: async () => {
          const current = modalRef.current
          if (!current || current.type !== 'recycle') return false
          return startJob('recycle', { folder: folderRef.current, files: current.files, confirm: true })
        },
      }) : null,
      modal && modal.type === 'stitch' ? h(StitchDialog, {
        folder: folderRef.current, files: modal.files, columns: modal.columns, prefs,
        onClose: () => setModal(null), onPickDirectory: pickDirectory,
        onStart: async (payload, meta) => {
          const ok = await startJob('stitch', payload)
          if (ok) updatePrefs({ lastOutputDir: meta.lastOutputDir })
          return ok
        },
      }) : null,
      modal && modal.type === 'batch' ? h(BatchExportDialog, {
        folder: folderRef.current, files: modal.files, prefs,
        onClose: () => setModal(null), onPickDirectory: pickDirectory,
        onStart: async (payload, meta) => {
          const ok = await startJob('batch-export', payload)
          if (ok) updatePrefs({ lastOutputDir: meta.lastOutputDir, exportFormat: meta.format, exportMaxMB: meta.maxMB, exportLongEdge: meta.longEdge })
          return ok
        },
      }) : null,
      modal && modal.type === 'single' ? h(SingleExportDialog, {
        folder: folderRef.current, item: modal.item, prefs,
        onClose: () => setModal(null), onPickDirectory: pickDirectory,
        onStart: async (payload, meta) => {
          const ok = await startJob('single-export', payload)
          if (ok) updatePrefs({ lastOutputDir: meta.outputDir, exportFormat: meta.format, exportMaxMB: meta.maxMB })
          return ok
        },
      }) : null,
      job && job.type === 'grouping' && groupingOpen ? h(GroupingProgressDialog, {
        job,
        onClose: () => setGroupingOpen(false),
        onCancel: () => { void cancelJob() },
      }) : null,
      job && job.type === 'face-grouping' && faceProgressOpen ? h(FaceGroupingProgressDialog, {
        job,
        onClose: () => setFaceProgressOpen(false),
        onCancel: () => { void cancelJob() },
      }) : null,
      modal && modal.type === 'ai-selection' ? h(AiSelectionDialog, {
        images: plainImagesRef.current.length ? plainImagesRef.current : images,
        groups: similarGroups,
        selectedNames: Array.from(selected),
        defaultBatchSize: prefs.aiBatchSize,
        savedAiCount: aiSelectPhoto.length,
        onLoadSaved: loadLastAiSelection,
        onClose: () => setModal(null),
        onStart: async (config) => {
          setAiProgressOpen(true)
          const ok = await startJob('ai-selection', {
            folder: folderRef.current, groups: similarGroupsRef.current, ...config,
          })
          if (!ok) setAiProgressOpen(false)
          if (ok) setModal(null)
          return ok
        },
      }) : null,
      job && job.type === 'ai-selection' && aiProgressOpen ? h(AiSelectionProgressDialog, {
        job,
        onClose: () => setAiProgressOpen(false),
        onCancel: () => { void cancelJob() },
      }) : null,
      outcome ? h(OutcomeModal, {
        outcome, onClose: () => setOutcome(null),
        onOpenFolder: (target) => { void openFolder(target, { resetView: true }) },
        onReveal: async (target) => {
          try { await api('/reveal', { body: { folder: target } }) } catch (error) { notify(error.message || String(error), 'error') }
        },
      }) : null,
      toast ? h('div', { className: 'pc-toast ' + toast.kind, role: toast.kind === 'error' ? 'alert' : 'status' }, toast.message) : null)
    }

    function apply(ctx) {
      clientCtx = ctx
      try {
        const locale = ctx.locale || (typeof ctx.get === 'function' ? ctx.get('locale') : null)
        if (locale && typeof locale.register === 'function') {
          ctx.effect(() => locale.register(NS, { zh: ZH, en: EN }), 'photo-view-and-selector: locale')
          currentTranslator = locale.bind(NS)
        }
      } catch (error) {
        console.error('[photo-view-and-selector] locale registration failed', error)
      }
      ctx.effect(() => ctx.slots.inject('main', () => {
        const removePage = ctx.slots.register({ name: 'main', key: PANEL_ID }, ViewAndSelectorPage)
        const removeIcon = ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
          name: 'sidebar.panellist', id: PANEL_ID, order: 55, label: () => tr('选片助手'),
        }, SidebarMark))
        return () => { if (removeIcon) removeIcon(); if (removePage) removePage() }
      }), 'photo-view-and-selector: panel')
    }

    return {
      name: 'photo-view-and-selector',
      inject: ['slots', 'locale'],
      apply,
      __i18n: { EN, ZH },
      __components: {
        ViewAndSelectorPage, Modal, Tile, SingleExportDialog, SettingsDialog,
        TargetFolderDialog, RecycleConfirmDialog, StitchDialog, BatchExportDialog, AiSelectionDialog, GroupingDialog, FaceGroupingProgressDialog, OutcomeModal,
      },
      __loader: { ImageLoadController },
      __helpers: {
        wheelScrollDelta, tileMetrics, formatPercent, buildGridLayout, layoutHitTest,
        collectVisibleTiles, collectVisibleHeaders, layoutImageRows, groupedWheelScrollTop,
        aiSelectionPeriod, aiSelectionCost, aiSelectionPlan, formatAiMoney,
        normalizeGroupingTier, normalizeGroupingTiers, validGroupingTier, normalizeFaceGrouping,
        normalizeImageSort, normalizeImageFormats, imageListingOptions,
      },
    }

  }
})
