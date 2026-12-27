# Photo View and Selector · 选片助手 (dsh-photo-view-and-selector)

[English](#english) · [中文](#中文)

---

## English

Photo View and Selector is a DeepSeek Harness plugin for browsing, sorting, copying, moving and exporting photos inside DSH. It adds a **选片助手** entry to the left sidebar and opens the workbench in the DSH main panel. No separate server, browser tab or executable is required. It is adapted from MioSleet's ImageThumbToDetailViewer; see [License](#license).

### Features

- **Browse:** lists supported images in the current folder only (no recursion), keeps the formats enabled in Settings and orders the list by the configured sort mode, then shows them in a responsive thumbnail grid. Images appear as they load. Use the toolbar or Ctrl+wheel to zoom; the image under the pointer stays anchored. Ctrl+wheel changes the image scale in the single-column view. Double-click a thumbnail to zoom to one column at 58%; while still single-column, zooming in further and double-clicking again returns to the previous zoom. Zooming out to two or more columns resets that toggle. Each tile keeps its checkbox and filename visible at the bottom-left, even when the tile is partly outside the viewport.
- **Unified responsive toolbar:** every button in the main workbench — header folder/settings controls, status banners, the match/selection/grouping/AI controls, zoom icons, grouped-view target buttons, job-bar cancel and all third-row actions — uses the same **32px** height as **Copy to folder**. The toolbars wrap by content width with no fixed stacking breakpoint: every button keeps the intrinsic width of its icon, full label and shortcut hint, and controls move to a new line only when the next one no longer fits. The match input and Match button form one search block; Select all, Clear selection, Image grouping, Auto select, the image count and zoom controls flow beside it and wrap independently as space runs out. The third row likewise keeps as many action buttons as fit and adds rows as needed. Wide windows retain the original compact three-row layout; shrinking the window adds only the rows required to keep every label readable. The rule is scoped to the main interface, so dialog buttons keep their existing sizes.
- **Select:** click a thumbnail to toggle it; Shift+click (or Shift+Enter / Shift+Space on a focused tile) selects a range. Match filenames or fragments separated by `,` or `，`: an exact filename match wins, otherwise a contains match; each term matches at most one image. Ctrl+A selects all and Esc clears the selection. The filename box and the selection stay in sync.
- **Image grouping (People / Similar):** click **Image grouping…** to open the grouping dialog. It has two tabs: **People** and **Similar images**. When a saved similar-group view is displayed, the button still becomes **Close groups**. The **Similar images** tab works as follows: **Use last grouping** reads the saved result without recalculating; **Regroup** recalculates every image in the current folder using the selected tier. Images are preprocessed before comparison: grayscale conversion, aspect-preserving resize to a uniform thumbnail, clipping at the 2nd–98th percentiles, and standardization to zero mean and unit standard deviation. dHash, aHash, aspect ratio tolerance, and the Pearson correlation of the normalized grayscale thumbnails are then compared and matching images are grouped with union-find on background threads. The dialog offers three tiers, which can be customized in **Settings**:

  | Tier | dHash threshold | aHash threshold | Aspect tolerance | Correlation minimum |
  | --- | ---: | ---: | ---: | ---: |
  | Strict | 18 | 22 | 6% | 0.70 |
  | Standard | 25 | 30 | 10% | 0.50 |
  | Loose | 35 | 40 | 16% | 0.32 |

  Larger hash thresholds and aspect tolerance, or a lower correlation minimum, group more images together. Each group is preceded by a separator with a checkbox that selects or clears the whole group; the checkbox stays in sync with manual selection (checked only when every image in the group is selected). Groups remain intact when thumbnails are unloaded and reloaded, and selected thumbnails are refreshed after grouping. When zooming with Ctrl+wheel in a grouped view, placeholder columns are inserted only into the group containing the image under the pointer; other groups keep their original horizontal positions. With multiple rows visible in a grouped view, one ordinary wheel event always moves exactly one row: the next or previous row is aligned with the first fully visible row, accounting for group headers and gaps (even if the device reports a large delta).
  **People tab (local ArcFace + body ReID):** click **Start people grouping** to process every image in the current folder entirely on this computer. ArcFace (`buffalo_l`: SCRFD detection plus a 512-d ArcFace embedding) compares faces, while a local person detector and a 256-d OSNet body-ReID model help attach back views and faceless photos by clothing and body appearance. Faces from the same photo can never merge. A body box that uniquely contains a detected face is linked to that identity; other bodies join an identity only when body similarity passes the stricter threshold. Unmatched back views form provisional body-only people groups. **Continuous-shot filling** is an explicit lower-confidence step: when the same person is confirmed by ArcFace at two filename-ordered positions, photos between those anchors can be assigned to that person using the lower continuity appearance threshold (or a sole candidate body), provided there is no conflicting other face/body and the gap is within the configured limit. These assignments are individually stored and displayed as **Includes continuous-shot inference**. Clicking a person card selects all of that person’s photos and closes the dialog; a group photo can belong to several people. Results are saved under `FaceGroups` in the output JSON and reload with the folder. Recognition never uploads photos. Accuracy depends on face size, angle, occlusion, lookalike faces, and clothing changes; review provisional/continuity results before organizing files.
- **Save and edit groups:** similar grouping results, People results, and the latest automatic selection result are saved together in the current folder as `dsh-photo-view-and-selector-output.json` and loaded automatically next time. The output JSON keeps group arrays under `groups`, People clusters under `FaceGroups`, and the selected filenames under `AiSelectPhoto`; a legacy `similar_group_image.json` file is renamed automatically on first read. Similar and People saves preserve each other’s data, as well as `AiSelectPhoto`; feature vectors are never written to this file. While similar groups are displayed, the button becomes **Close groups**: it returns to the plain grid and keeps the JSON file; the grouping dialog can reopen the saved result later. Regrouping recalculates all images and replaces existing similar groups, including manual edits, while preserving `AiSelectPhoto` and `FaceGroups`. In grouped view with all images grouped, selected images can be moved with **Group into new group** (new group at the bottom) or **Group into chosen group** (click **To this group** on the target group’s rule); the moved images are deselected afterwards. Empty groups are removed. The action row order is: copy to new filter, copy to folder, move to new filter, move to folder, group into new group, group into chosen group, Recycle Bin, stitch, image adjust/export.
- **AI auto selection:** click **Auto select**, directly to the right of the grouping button, to open the configuration dialog. The images-per-comparison value is always taken from **Settings → Auto select → Images per comparison** (default 50); it is configured only in global Settings and is not shown again in the dialog. If any images are selected in the workbench, only the selected images are candidates and uploaded to DeepSeek Flash; if nothing is selected, all images in the folder are candidates. **Images to select (defaults to selected group count)** defaults to the number of groups represented by the selected images—for example, selecting images from 10 of 13 groups defaults to 10 (when no grouping exists, the fallback is up to 10 candidates or all candidates if fewer). Also set whether to include same-name images (off by default; when off, one representative is kept per basename, preferring JPG/PNG) and whether to use high-detail images (off by default). Existing groups are hard batch boundaries: a 40-image group followed by a 20-image group is submitted as 40 and 20, never mixed to fill the limit; a group larger than the limit is split inside that group. The dialog shows a live token/cost estimate with peak/off-peak pricing and yellow cost/accuracy hints. Only the planned candidates are sent to the `deepseek-flash` model configured in DSH (thinking disabled), and progress updates from 0 to the total as each batch returns. When complete, it selects the highest-scoring images according to the requested count and stores their filenames in `AiSelectPhoto` inside the output JSON. The footer provides **Cancel**, **Load last selection result**, and **Start auto selection**; loading restores the saved filenames into the workbench selection.
- **Organize:** copy or move selected images into a new `<current folder name>_筛选_XX` folder or a folder you choose. For example, when the current folder is `张三`, the new folders are `张三_筛选_01`, `张三_筛选_02`, and so on. Existing files are never overwritten. Move to Recycle Bin asks for confirmation (Windows only). Operations run in the background with progress, cancellation and a result summary; target folders can be opened from the result.
- **Export:** stitch selected images at the current column count into a wide PNG/JPG with filename labels and an attribution footer; batch adjust & export with optional long-edge scaling, JPEG size limit and output folder; or open the single-image editor to scale, rotate, pan, crop, slice, resize and export as JPG/PNG. Batch adjust & export always defaults its output folder to the currently opened image folder, not the last export folder. The single-image editor always defaults its output folder to the folder containing the current image (not the last output folder used elsewhere) and resets to that folder with Restore original. If the source does not fully cover the export area, a confirmation appears first: uncovered areas are white for JPG and transparent for PNG.
- **Settings:** image sort order (filename A→Z, EXIF capture time, file-modified time, or file size; all ascending with filename tie-breaks), the file formats shown (RAW, JPG, PNG, and Other for BMP/GIF/TIFF/WebP; at least one must stay checked), thumbnail size, preview/full-quality parallelism, thumbnail cache, load-all-thumbnails, export defaults, the images per comparison used by Auto select (configured only here), the dHash/aHash/aspect/correlation parameters for the Strict, Standard, and Loose grouping tiers, ArcFace parameters (face match threshold 0.45, detection score 0.55, minimum face size 32 px), body ReID parameters (enabled by default; body appearance match threshold 0.65, detection score 0.45), continuous-shot filling (enabled by default; up to 5 intermediate photos, continuity appearance threshold 0.50), and environment diagnostics. EXIF sorting prefers DateTimeOriginal, then DateTimeDigitized and DateTime, and falls back to the file-modified time when no usable EXIF exists. Hover over a grouping parameter to see what it measures and which direction makes grouping looser. Preferences are saved in the current browser, and the last folder reopens automatically.

### Shortcuts

| Input | Action |
| --- | --- |
| Mouse wheel | Scroll one preview row per notch when the viewport is taller than a tile; otherwise scroll in 45px steps |
| Ctrl + wheel | Zoom while keeping the image under the pointer anchored |
| Double-click a thumbnail | Zoom to one column at 58%; double-click again while still single-column to return to the previous zoom |
| Click a thumbnail | Toggle selection |
| Shift + click / Shift + Enter / Shift + Space | Select a range |
| Enter in the match box | Match filenames |
| Ctrl+A / Esc | Select all / clear selection (outside text fields; Esc also closes dialogs) |
| Ctrl+S / Ctrl+Shift+S | Stitch thumbnails / batch or single-image export |
| Ctrl+C / Ctrl+X | Copy / move to a chosen folder |
| Delete / Backspace | Move to Recycle Bin (asks first) |

### Requirements and installation

- DSH `^0.4.0-rc.1`.
- Python 3.10+ with Pillow; install rawpy if you need RAW support: `pip install Pillow rawpy`. If Python is not on PATH, set `pythonPath` in the plugin config or set the `PHOTO_VIEW_AND_SELECTOR_PYTHON` environment variable.
- People grouping is optional and uses separate local packages and model weights. Install the packages with `python -m pip install -r requirements-face.txt` (numpy, opencv-python, insightface, onnxruntime, openvino). Put model files in `~/.dsh/photo-view-and-selector/models` (on Windows `%USERPROFILE%\.dsh\photo-view-and-selector\models`), or point `PHOTO_VIEW_AND_SELECTOR_MODEL_DIR` at another root:
  - `insightface/models/buffalo_l/det_10g.onnx` and `w600k_r50.onnx` from InsightFace's official `buffalo_l.zip` model pack (`https://github.com/deepinsight/insightface/releases/download/model-zoo/buffalo_l.zip`; the zip also contains extra landmark/gender-age files that are not used).
  - `openvino/person-detection-retail-0013.xml`, `person-detection-retail-0013.bin`, and `openvino/person-reidentification-retail-0270.onnx` from the Intel Open Model Zoo 2023.0 files for `person-detection-retail-0013` and `person-reidentification-retail-0286`. The ReID ONNX file is named `...0270.onnx` in OpenVINO's 0286 directory and is the OSNet backbone. Source URLs: `https://storage.openvinotoolkit.org/repositories/open_model_zoo/2023.0/models_bin/1/person-detection-retail-0013/FP32/` and `https://storage.openvinotoolkit.org/repositories/open_model_zoo/2023.0/models_bin/1/person-reidentification-retail-0286/person-reidentification-retail-0270.onnx`.
  - Weights are intentionally not included in the npm package. InsightFace pretrained packs carry their own non-commercial research terms; check model/licence terms before redistributing. People grouping is unavailable, with a clear hint in the dialog, until packages and files are present; all other features keep working. After setup, inference is offline and the files are never uploaded.
- Install from npm in a Web profile: `dsh plugin --profile web add dsh-photo-view-and-selector` ([npm package](https://www.npmjs.com/package/dsh-photo-view-and-selector)). You can also install from this repository with `dsh plugin --profile web add github:miosleet/dsh-photo-view-and-selector`. The Desktop profile is managed by the app: use **Plugins → Add plugin** to choose this folder or bundle.
- In DSH, open **Plugins → Add plugin** and choose this folder or bundle, then open **选片助手** from the left sidebar. Enter or paste an image folder path and press Enter, or use **Choose folder…**. Image and file processing is local; only when you explicitly start **Auto select** are the submitted images sent to the DeepSeek model route configured in DSH (requires a signed-in DeepSeek account or another configured image-capable `deepseek-flash` route).
- Runtime testing has been performed on Windows with DSH Desktop `0.4.0-rc.1`. Linux, macOS, and the DSH Web profile have not been runtime-verified yet. The plugin uses the host's Node.js, Python 3.10+ with Pillow, and optional rawpy; it has no lifecycle install scripts and does not store model credentials. File operations and image analysis are local. Only an explicitly started Auto select run sends the planned candidate images to the `deepseek-flash` model route configured in DSH.

### Agent tool

The plugin registers a `photo_view_and_selector` Agent tool with `status`, `list`, `match`, `transfer`, `recycle`, `stitch`, `export` and `export_single`. It uses the same backend as the workbench. `recycle` requires `confirm: true`, and write actions never overwrite existing files.

### Limitations

- Only images directly inside the chosen folder are listed.
- RAW decoding depends on rawpy/libraw; some camera models may not open.
- Recycle Bin is available on Windows only.
- One background job runs at a time. Cancelled jobs leave already completed files in place; GIF is handled as a still image (first frame).
- People grouping is clustering rather than registered-face classification: it labels groups “人物 01” etc. and does not know names. Long-shot faces, heavy occlusion, masks, children/age gaps, twins/lookalikes, and clothing changes may split a person or merge different people. Body-only groups and continuity assignments are provisional; review them before moving/exporting. Model inference is CPU-only in this release and can take several seconds per photo; weights and packages must be installed separately.

### License

Adapted from **[ImageThumbToDetailViewer / 选片助手工作台](https://github.com/miosleet/ImageThumbToDetailViewer)**, © MioSleet, under **CC BY-NC-SA 4.0**. This modified plugin remains under the same license: attribution is required, commercial use is not allowed, and derivatives must use the same license. See [LICENSE](./LICENSE) and [NOTICE](./NOTICE).

### Directory listing authorization

This project authorizes [DSH Plugin](https://dsh-plugin.org/) to list this repository and display its plugin information.

---

## 中文

选片助手是 DeepSeek Harness 内的图片选片与导出插件。它在 DSH 左侧栏增加一个「选片助手」入口，并在主面板中直接打开工作台，不需要单独启动服务、浏览器标签页或可执行程序。本插件由 MioSleet 的 ImageThumbToDetailViewer 改造而来，授权信息见[来源与许可](#来源与许可)。

### 功能

- **浏览：** 只列出当前文件夹内的受支持图片（不递归），仅保留全局设置中勾选的图片格式，并按设置的排序方式排列，再以自适应缩略图网格展示；图片加载完成后逐张显示。可用工具条或 `Ctrl + 滚轮` 缩放，鼠标下的图片保持锚定；单列时 `Ctrl + 滚轮` 调整单张图片的显示大小。双击缩略图放大到单列 58%；在仍为单列时可以继续放大，再次双击回到双击前的档位；若缩小到两列及以上，则恢复记忆重置。缩略图的复选框和文件名固定在左下角，图片只露出一部分时也会留在可见区域内。
- **统一响应式工具栏：** 主界面所有按钮——顶部选择文件夹与设置、状态提示按钮、匹配/全选/分组/自动选片、缩放加减图标、分组视图的「到该组」、任务栏取消以及第三行全部操作按钮——都使用与「复制到文件夹」一致的 **32px** 高度。工具栏按内容宽度自动换行，没有固定的纵向堆叠断点：每个按钮都保持图标、完整文字和快捷键标注所需的固有宽度，只有当前一行放不下下一个控件时才新增一行。匹配输入框和「匹配」按钮组成一个搜索区块；全选、全不选、图片分组、自动选片、图片数量统计和缩放控件在其右侧依次排布，空间不足时各自换行。第三行同样尽量在一行内放置尽量多的操作按钮，放不下再增加行数。宽窗口保留原有紧凑三行布局；窗口缩小时只增加确保所有文字完整显示所需的行数。样式只作用于主界面，弹窗按钮保留原尺寸。
- **选择：** 单击缩略图勾选/取消；`Shift + 单击`（或聚焦后 `Shift + Enter` / `Shift + 空格`）选择范围。文件名匹配支持用 `,` 或 `，` 分隔多个名称或片段：完整文件名优先，其次按包含匹配；每个输入项最多匹配一张图片。`Ctrl + A` 全选、`Esc` 全不选；文件名输入框和勾选结果保持同步。
- **图片分组（人物分组／相似分组）：** 点击「图片分组…」打开分组弹窗；弹窗有两个选项卡，第一个是「人物分组」，第二个是「相似分组」。当正在显示相似分组视图时，主按钮仍为「关闭分组」。「相似分组」选项卡的功能如下：「使用上次分组」直接读取已保存的结果，不重新计算；「重新分组」按当前选中的档位重新计算当前文件夹的全部图片，并替换已有相似分组（包括手动调整）；分组显示期间按钮变为「关闭分组」，点击后仅关闭分组视图并保留 JSON 文件。分组前会先把图片转为灰度，保持宽高比缩放为统一尺寸，用第 2 与第 98 百分位裁剪高光和阴影，再做零均值、单位标准差标准化；随后比较 dHash、aHash、宽高比容差及标准化灰度缩略图的 Pearson 相关系数，并用并查集合组。弹窗提供三个档位，可在「设置」中调整：

  | 档位 | dHash 阈值 | aHash 阈值 | 宽高比容差 | 相关系数下限 |
  | --- | ---: | ---: | ---: | ---: |
  | 严格 | 18 | 22 | 6% | 0.70 |
  | 标准 | 25 | 30 | 10% | 0.50 |
  | 宽松 | 35 | 40 | 16% | 0.32 |

  dHash/aHash 阈值越大、宽高比容差越大、相关系数下限越低，越容易分到同组。每组之前有一条带复选框的分隔线，可全选或全不选该组；复选框会跟随手动选择同步（仅当该组全部图片都已选中时勾选）。缩略图卸载并重新加载后仍保持分组，分组完成后会重新加载已选中的图片。分组状态下用 `Ctrl + 滚轮` 缩放时，只给鼠标下图片所在的组补占位格来调整左右位置，其他组保持原来的横向位置。分组视图同屏显示多行时，一次普通滚轮事件固定只移动一行：让下一行或上一行对齐当前第一条完整可见行的屏幕位置，自动计入分组标题与间隔；即使设备上报的 `deltaY` 较大也不会一次跳多行。
  **人物分组选项卡（本地 ArcFace + 人体 ReID）：** 点击「开始人物分组」会分析当前文件夹的全部图片，全程在本机运行。ArcFace（`buffalo_l`：SCRFD 人脸检测 + 512 维 ArcFace 特征）判断人脸是否同一个人；本地行人检测器和 256 维 OSNet 人体 ReID 模型根据衣着、体态等外观，把背影和无脸照片辅助关联到已有身份。同一张照片中的不同人脸绝不会合并；人体框内唯一包含一张已识别人脸时，会把该人体与身份关联；其他无脸人体只有达到更严格的人体相似度阈值才会归入；完全找不到人脸锚点的背影会形成临时的「仅背影/无正脸」人物组。**连续拍摄补全**是单独的较低置信度推断：同一人物按文件名顺序在前后两处都由 ArcFace 确认时，中间照片若没有其他人脸/人体冲突，且间隔不超过设定值，可依据较低的人体外观阈值（或在没有外观锚点时只有唯一人体候选）归入该人物；每一张都会在结果中标记为「含连续拍摄推断」。点击人物卡片会选中该人物的全部照片并关闭弹窗；合影可以同时属于多个人物。人物结果保存在输出 JSON 的 `FaceGroups` 中并随文件夹恢复；识别过程绝不上传照片。准确率受小脸、角度、遮挡、双胞胎/相似长相及换衣影响，整理文件前请先核对临时组与连续推断结果。
- **保存与调整分组：** 相似分组结果、人物分组结果和最近一次自动选图结果一起保存到当前文件夹的 `dsh-photo-view-and-selector-output.json`，下次打开时自动读取。输出 JSON 在 `groups` 中保存相似分组，在 `FaceGroups` 中保存人物聚类，在 `AiSelectPhoto` 中保存自动选中的图片文件名；不会写入人脸或人体特征向量。首次读取时会把旧文件名 `similar_group_image.json` 自动改名迁移。相似分组与人物分组互相保留，也会保留 `AiSelectPhoto`。「使用上次分组」可重新显示相似分组结果；「重新分组」会重新读取全部图片，并按所选档位生成和保存新的相似分组，不会清除 `AiSelectPhoto` 或 `FaceGroups`。在全部已分组的分组显示状态下，可以用「分组到新组」把选中图片直接移到最下方的新组，或用「分组到指定组」：各组横线文字后会显示「到该组」按钮，点击即可把选中图片移入该组；移动完成后会自动取消这些图片的勾选，空组会自动移除。第三行操作按钮顺序为：复制到新筛选、复制到文件夹、移动到新筛选、移动到文件夹、分组到新组、分组到指定组、移入回收站、拼接缩略图、图片调整导出。
- **自动选片：** 点击分组按钮右侧的「自动选片」打开配置弹窗。「单次对比的图片数量」始终读取 **设置 → 自动选片 → 单次对比的图片数量**（默认 50），只在全局设置中显示和修改，不再出现在自动选片弹窗中。若工作台中有选中的图片，则仅以选中的图片为候选并上传到 DeepSeek Flash；若未选择任何图片，则使用当前文件夹的全部图片。**「需要选中的图片数量（默认为选中组数）」** 默认等于所选图片涉及的组数——例如总共 13 组、选中的图片来自其中 10 组时默认为 10（若完全没有分组，则沿用原有回退规则：候选不超过 10 张时全选，否则默认 10 张）。还可设置是否包含同名图片（默认否；关闭时同名只保留一张代表，优先 JPG/PNG）、是否使用高清图片（默认否）。分组是不可跨越的批次边界：40 张组和 20 张组分别提交 40 张和 20 张，不会为了凑满上限跨组拼接；单组超过上限时在该组内继续拆分。弹窗实时显示按高峰／空闲时段计算的 tokens 与中美元费用预测，黄色提示只做提醒不阻止开始。只有规划出的候选图片会发送给 DSH 中配置的 `deepseek-flash` 模型（关闭思考模式）逐批对比，每批返回后更新进度；完成后按评分自动勾选所需数量的图片并显示结果与实际用量，同时把选中的文件名保存到输出 JSON 的 `AiSelectPhoto`。弹窗底部按钮为「取消」「加载上次选图结果」「开始自动选图」；点击加载会把上次保存的选图结果恢复到工作台的选中状态。
- **整理：** 把选中图片复制或移动到新的 `<当前文件夹名>_筛选_XX` 文件夹或指定文件夹；例如当前文件夹为 `张三` 时，依次创建 `张三_筛选_01`、`张三_筛选_02` 等。同名文件不会覆盖。移入回收站前会确认（仅 Windows 可用）。操作在后台进行，支持查看进度、取消任务和查看结果摘要，并可从结果中打开目标文件夹。
- **导出：** 可按当前列数把选中图片拼接为带文件名条和署名栏的宽幅 PNG/JPG；支持批量图片调整导出（可选长边缩放、JPEG 大小上限和输出文件夹）；单图编辑器支持缩放、旋转、平移、裁切、切片、分辨率和 JPG/PNG 导出。批量图片调整导出的输出文件夹始终默认为当前打开的图片文件夹，不沿用上次导出目录。单图编辑器的输出文件夹始终默认为当前图片所在文件夹，不沿用其他导出上次选择的目录；点击「还原为初始」也会恢复到当前图片所在文件夹。原图未完全覆盖导出区域时会先确认；确认后 JPG 的未覆盖区域填白，PNG 的未覆盖区域透明。
- **设置：** 可调整图片排序方式（按文件名 A→Z、按 EXIF 时间、按文件更改时间或按文件大小；均从小到大，值相同时再按文件名排序）、显示的图片格式（RAW、JPG、PNG，以及其他包括 BMP、GIF、TIFF、WebP；至少保留一种）、缩略图大小、预览/完整画质的并行加载数量、缩略图缓存、是否加载全部缩略图、默认导出选项、自动选片使用的「单次对比的图片数量」（仅在此处配置）、严格／标准／宽松三个相似图片分组档位的 dHash/aHash/宽高比容差/相关系数下限、ArcFace 参数（人脸匹配阈值 0.45、人脸检测置信度 0.55、最小人脸尺寸 32 像素）、人体 ReID 参数（默认启用；人体外观匹配阈值 0.65、人体检测置信度 0.45）、连续拍摄补全（默认启用；最大间隔 5 张、连续补全人体外观阈值 0.50），并可查看和重新检测图像环境。按 EXIF 时间排序时优先读取 DateTimeOriginal，其次 DateTimeDigitized 和 DateTime；没有可用 EXIF 时回退到文件更改时间。鼠标悬浮在分组参数上会显示该参数的含义及宽松方向。偏好保存在当前浏览器中，上次打开的文件夹会自动恢复。

### 快捷键

| 操作 | 功能 |
| --- | --- |
| 鼠标滚轮 | 可视区高于单格时每档滚动一行缩略图；否则按 45px 小幅滚动 |
| `Ctrl + 滚轮` | 缩放网格，并保持鼠标下的图片位置 |
| 双击缩略图 | 放大到单列 58%；在仍为单列时再次双击回到双击前的档位 |
| 单击缩略图 | 勾选 / 取消 |
| `Shift + 单击` / `Shift + Enter` / `Shift + 空格` | 范围选择 |
| 文件名输入框内 Enter | 匹配文件名 |
| `Ctrl + A` / `Esc` | 全选 / 全不选（焦点不在输入框时；Esc 也会关闭弹窗） |
| `Ctrl + S` / `Ctrl + Shift + S` | 拼接缩略图 / 批量或单图调整导出 |
| `Ctrl + C` / `Ctrl + X` | 复制 / 移动到指定文件夹 |
| `Delete` / `Backspace` | 移入回收站（需确认） |

### 环境要求与安装

- DSH `^0.4.0-rc.1`。
- Python 3.10+ 与 Pillow；需要处理 RAW 时安装 rawpy：`pip install Pillow rawpy`。如果 Python 不在 PATH 中，可在插件配置里设置 `pythonPath`，或设置环境变量 `PHOTO_VIEW_AND_SELECTOR_PYTHON`。
- 人物分组是可选功能，需要另装本地依赖与模型权重，不在 npm 包内。安装 Python 包：`python -m pip install -r requirements-face.txt`（numpy、opencv-python、insightface、onnxruntime、openvino）。把模型放到 `~/.dsh/photo-view-and-selector/models`（Windows 为 `%USERPROFILE%\.dsh\photo-view-and-selector\models`），或通过环境变量 `PHOTO_VIEW_AND_SELECTOR_MODEL_DIR` 指向其他根目录：
  - 从 InsightFace 官方 `buffalo_l.zip` 模型包下载并解压，把 `det_10g.onnx`、`w600k_r50.onnx` 放到 `insightface/models/buffalo_l/`（包内其他关键点、性别年龄文件本功能不使用）：`https://github.com/deepinsight/insightface/releases/download/model-zoo/buffalo_l.zip`
  - 从 Intel Open Model Zoo 2023.0 下载到 `openvino/`：`person-detection-retail-0013.xml` 与同目录的 `.bin`，地址 `https://storage.openvinotoolkit.org/repositories/open_model_zoo/2023.0/models_bin/1/person-detection-retail-0013/FP32/`；人体 ReID 使用 `person-reidentification-retail-0286` 目录里的 OSNet 模型，下载 `https://storage.openvinotoolkit.org/repositories/open_model_zoo/2023.0/models_bin/1/person-reidentification-retail-0286/person-reidentification-retail-0270.onnx` 并保存为 `openvino/person-reidentification-retail-0270.onnx`。
  - 权重有意不随 npm 包分发。InsightFace 预训练模型包有其自带的非商业研究条款；再分发前请核对模型及许可证条款。依赖或模型缺失时人物分组会禁用并在弹窗中给出缺失项，其他功能仍可用；配置完成后推理全部离线，不上传图片。
- 在 Web Profile 中可通过 npm 安装：`dsh plugin --profile web add dsh-photo-view-and-selector`（[npm 包](https://www.npmjs.com/package/dsh-photo-view-and-selector)）。也可以通过本仓库安装：`dsh plugin --profile web add github:miosleet/dsh-photo-view-and-selector`。Desktop Profile 由应用管理：请在 **Plugins → Add plugin** 中选择本目录或插件包（bundle）。
- 在 DSH 的 **Plugins → Add plugin** 中选择本目录或插件包（bundle），然后从左侧栏打开 **选片助手**。输入或粘贴图片文件夹路径后按 Enter，或点击「选择文件夹…」。图片和文件处理在本机完成；只有主动开始「自动选片」时，提交的图片才会发送给 DSH 中配置的 DeepSeek 模型路线（需要已登录的 DeepSeek 账号或其他支持图片的 `deepseek-flash` 路线）。
- 目前已在 Windows 的 DSH Desktop `0.4.0-rc.1` 上进行运行时测试；Linux、macOS 与 DSH Web Profile 尚未完成实际运行验证。插件使用宿主提供的 Node.js、Python 3.10+ 与 Pillow，RAW 解码可选 rawpy；没有安装期生命周期脚本，不保存模型凭据。文件操作和图像分析在本机完成，只有主动开始自动选片时，才会把规划出的候选图片发送给 DSH 中配置的 `deepseek-flash` 模型路线。

### Agent 工具

插件注册了一个 `photo_view_and_selector` Agent 工具，支持 `status`、`list`、`match`、`transfer`、`recycle`、`stitch`、`export` 和 `export_single`，与工作台共用同一套后端。`recycle` 必须显式传入 `confirm: true`；所有写操作都不会覆盖已有文件。

### 限制

- 只列出所选文件夹直接包含的图片。
- RAW 解码依赖 rawpy/libraw，部分相机型号可能无法读取。
- 回收站仅 Windows 可用。
- 同时只运行一个后台任务。取消任务时已经完成的文件会保留；GIF 按静态图处理（只使用第一帧）。
- 人物分组是开放集聚类而不是预先登记的人脸分类：自动命名为“人物 01”等，不会知道真实姓名。远景小脸、严重遮挡、口罩、儿童成长、双胞胎/长相相似、换衣等情况可能拆错或误合并。纯背影临时组和连续拍摄推断均属于较不确定结果，整理前请人工核对。当前只使用 CPU 推理，每张照片可能需要数秒，权重与依赖需要单独安装。

### 来源与许可

原作：**[选片助手工作台（ImageThumbToDetailViewer）](https://github.com/miosleet/ImageThumbToDetailViewer)**，作者 **MioSleet**，基于 **CC BY-NC-SA 4.0** 授权。本插件是对原作的修改版，继续采用同一授权：需保留署名、不得用于商业目的，修改后的作品需使用相同许可。完整许可见 [LICENSE](./LICENSE)，修改说明见 [NOTICE](./NOTICE)。

### 目录收录授权

This project authorizes [DSH Plugin](https://dsh-plugin.org/) to list this repository and display its plugin information.

本项目授权 [DSH Plugin](https://dsh-plugin.org/) 收录本仓库并展示插件信息。
