#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
选片助手（DSH 插件）的无界面图像服务。

本文件由原 ImageThumbToDetailViewer（作者 MioSleet，CC BY-NC-SA 4.0）
中的图像读取、拼接与调整导出逻辑改造而来，去掉了 PySide6 依赖，只保留
Pillow（必需）与 rawpy（读取 RAW 时可选）。

协议：node 宿主进程以 `python view_and_selector.py <command>` 启动，向 stdin 写入
一个 JSON 对象，并从 stdout 逐行读取 NDJSON：
  {"type":"progress","current":1,"total":10,"message":"..."}
  {"type":"result","data":{...}}
  {"type":"error","message":"..."}
stdout 只用于协议；日志和 traceback 都写 stderr。
"""

from __future__ import annotations

import ctypes
import io
import json
import math
import os
import shutil
import subprocess
import sys
import threading
import traceback
import warnings
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime
from pathlib import Path

warnings.filterwarnings("ignore")

from PIL import Image, ImageDraw, ImageFont, ImageOps

try:
    import rawpy
except Exception:  # pragma: no cover - 取决于运行环境
    rawpy = None

try:
    import PIL
except Exception:  # pragma: no cover
    PIL = None


RAW_EXTS = {
    ".arw", ".cr2", ".cr3", ".nef", ".nrw", ".dng", ".raf", ".rw2",
    ".orf", ".pef", ".sr2", ".srf", ".3fr", ".erf", ".kdc", ".mrw",
    ".raw", ".rwl", ".x3f", ".iiq", ".mos", ".mef", ".ari",
}
COMMON_EXTS = {".jpg", ".jpeg", ".png", ".bmp", ".gif", ".tif", ".tiff", ".webp"}
IMAGE_EXTS = COMMON_EXTS | RAW_EXTS

STITCH_WIDTH = 3840
STITCH_MAX_PIXELS = 150_000_000
STITCH_FOOTER_HEIGHT = 200
STITCH_FOOTER_TEXT = "导出使用工具：选图助手-Made by : 澪霰MioSleet"
SINGLE_MAX_PIXELS = 240_000_000

_FONT_CANDIDATES = (
    r"C:\Windows\Fonts\msyh.ttc",
    r"C:\Windows\Fonts\msyhbd.ttc",
    r"C:\Windows\Fonts\simhei.ttf",
    r"C:\Windows\Fonts\simsun.ttc",
    r"C:\Windows\Fonts\Deng.ttf",
    "/System/Library/Fonts/PingFang.ttc",
    "/System/Library/Fonts/STHeiti Medium.ttc",
    "/System/Library/Fonts/Hiragino Sans GB.ttc",
    "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc",
    "/usr/share/fonts/opentype/noto/NotoSansCJKsc-Regular.otf",
    "/usr/share/fonts/truetype/noto/NotoSansCJK-Regular.ttc",
    "/usr/share/fonts/truetype/wqy/wqy-microhei.ttc",
    "/usr/share/fonts/truetype/arphic/uming.ttc",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
    "/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf",
)


_EMIT_LOCK = threading.Lock()


def emit(obj):
    """向 stdout 写一行 UTF-8 JSON，不经过文本缓冲。"""

    data = json.dumps(obj, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    with _EMIT_LOCK:
        sys.stdout.buffer.write(data + b"\n")
        sys.stdout.buffer.flush()


def progress(current, total, message=None):
    event = {"type": "progress", "current": int(current), "total": int(total)}
    if message:
        event["message"] = str(message)
    emit(event)


def fmt_name(value):
    fmt = str(value or "JPEG").strip().upper()
    if fmt in ("JPG", "JPEG"):
        return "JPEG"
    if fmt == "PNG":
        return "PNG"
    raise ValueError("目标格式只支持 jpg 或 png")


def fmt_ext(fmt):
    return ".jpg" if fmt == "JPEG" else ".png"


def _has_alpha(image):
    return image.mode in ("RGBA", "LA", "PA") or (
        image.mode == "P" and "transparency" in image.info
    )


def flatten_rgb(image):
    """把任意模式转成 RGB；通用展平默认填黑（单图导出在 cmd_single 中按目标格式另算底色）。"""

    if image.mode == "RGB":
        return image
    if image.mode == "RGBA":
        background = Image.new("RGB", image.size, (0, 0, 0))
        background.paste(image, mask=image.getchannel("A"))
        return background
    if image.mode == "LA":
        rgba = image.convert("RGBA")
        background = Image.new("RGB", rgba.size, (0, 0, 0))
        background.paste(rgba, mask=rgba.getchannel("A"))
        return background
    return image.convert("RGB")


def _raw_to_pil(path, full=False):
    if rawpy is None:
        raise RuntimeError("读取 RAW 需要 rawpy，请先执行：pip install rawpy")

    with rawpy.imread(str(path)) as raw:
        if not full:
            try:
                thumb = raw.extract_thumb()
                if thumb.format == rawpy.ThumbFormat.JPEG:
                    im = Image.open(io.BytesIO(thumb.data))
                    im.load()
                    return ImageOps.exif_transpose(im).convert("RGB")
                if thumb.format == rawpy.ThumbFormat.BITMAP:
                    return Image.fromarray(thumb.data).convert("RGB")
            except Exception:
                # 没有内嵌预览或内嵌预览损坏时退回 half_size 解码。
                pass

        rgb = raw.postprocess(
            use_camera_wb=True,
            half_size=not full,
            no_auto_bright=False,
            output_bps=8,
        )
        return Image.fromarray(rgb).convert("RGB")


def load_source(path, full=False, max_edge=None):
    """
    读取完整画质或预览画质，完成 EXIF 方向校正。

    full=True 时 RAW 做完整分辨率解码；full=False 时 RAW 优先用内嵌预览，
    否则 half_size 解码。max_edge>0 时只缩小、不放大。
    """

    path = Path(path)
    if not path.is_file():
        raise FileNotFoundError("文件不存在：" + str(path))

    suffix = path.suffix.lower()
    if suffix in RAW_EXTS:
        image = _raw_to_pil(path, full=full)
    else:
        with Image.open(path) as original:
            original.seek(0)
            image = ImageOps.exif_transpose(original).copy()

    if max_edge and max(image.size) > max_edge:
        image.thumbnail((max_edge, max_edge), Image.Resampling.LANCZOS)
    return image


def _clean_exif_text(value):
    if isinstance(value, bytes):
        try:
            value = value.decode("ascii", "ignore")
        except Exception:
            value = value.decode("utf-8", "ignore")
    if not isinstance(value, str):
        return ""
    return value.replace("\x00", "").strip()


def _exif_datetime(value):
    """解析 EXIF 中的日期时间；Date/Time 标签通常没有时区信息。"""

    text = _clean_exif_text(value)
    if not text:
        return None
    for fmt in ("%Y:%m:%d %H:%M:%S", "%Y-%m-%d %H:%M:%S", "%Y/%m/%d %H:%M:%S"):
        try:
            parsed = datetime.strptime(text, fmt)
        except ValueError:
            continue
        if 1900 <= parsed.year <= 2999:
            return parsed
    return None


def _image_capture_time(image):
    exif = image.getexif()
    inner = {}
    try:
        candidate = exif.get_ifd(0x8769)
        if isinstance(candidate, dict):
            inner = candidate
    except Exception:
        pass
    for tags, label in (
        ((36867,), "exif-original"),
        ((36868,), "exif-digitized"),
        ((306,), "exif-datetime"),
    ):
        for tag in tags:
            for container in (inner, exif):
                value = container.get(tag)
                found = _exif_datetime(value)
                if found is not None:
                    return found, label, _clean_exif_text(value)
    return None


def read_capture_time(path):
    """
    读取用于排序的拍摄时间。优先级：EXIF DateTimeOriginal → DateTimeDigitized →
    DateTime；没有可用 EXIF 时回退到文件修改时间（本地时区）。
    """

    found = None
    try:
        with Image.open(path) as image:
            found = _image_capture_time(image)
    except Exception:
        found = None
    if found is None and Path(path).suffix.lower() in RAW_EXTS and rawpy is not None:
        # 某些 RAW 无法直接由 Pillow 读取；相机通常会在内嵌 JPEG 预览中保留 EXIF。
        try:
            with rawpy.imread(str(path)) as raw:
                thumb = raw.extract_thumb()
                if thumb.format == rawpy.ThumbFormat.JPEG:
                    with Image.open(io.BytesIO(thumb.data)) as image:
                        found = _image_capture_time(image)
        except Exception:
            found = None
    if found is None:
        parsed = datetime.fromtimestamp(Path(path).stat().st_mtime)
        source = "file-mtime"
        raw_value = parsed.strftime("%Y:%m:%d %H:%M:%S")
    else:
        parsed, source, raw_value = found
    try:
        time_ms = int(parsed.timestamp() * 1000)
    except (OverflowError, OSError, ValueError):
        time_ms = None
    return {
        "time": parsed.strftime("%Y%m%d%H%M%S"),
        "timeMs": time_ms,
        "source": source,
        "rawValue": raw_value,
    }


def cmd_capture_times(args):
    """只读地读取排序用的时间信息，不修改任何文件。"""

    items = args.get("items") or []
    total = len(items)
    counts = {"exif-original": 0, "exif-digitized": 0, "exif-datetime": 0, "file-mtime": 0}
    rows = []
    for index, item in enumerate(items):
        path = str(item.get("path") or "")
        name = str(item.get("name") or Path(path).name)
        if index == 0 or (index + 1) % 10 == 0 or index + 1 == total:
            progress(index, total, "正在读取拍摄时间 %d/%d：%s" % (index + 1, total, name))
        try:
            row = read_capture_time(path)
            counts[row["source"]] = counts.get(row["source"], 0) + 1
            rows.append({"name": name, **row})
        except Exception as error:
            rows.append({"name": name, "time": None, "timeMs": None, "source": None, "error": str(error) or error.__class__.__name__})
    return {"items": rows, "counts": counts}


GROUPING_EDGE = 64
GROUPING_CORRELATION_EDGE = 16
GROUPING_CLIP_PERCENT = 2.0


def _histogram_quantile(histogram, total, fraction):
    """返回 0–255 直方图按像素数计的分位值。"""

    target = max(1, min(total, int(math.ceil(total * fraction))))
    cumulative = 0
    for value, count in enumerate(histogram):
        cumulative += count
        if cumulative >= target:
            return float(value)
    return 255.0


def _normalize_grayscale(image):
    """
    生成用于相似度比较的标准化灰度缩略图（Pillow F 模式浮点图）。

    先将图片转为灰度并等比缩放，使长边为 GROUPING_EDGE；再用 2%–98%
    分位裁剪高光与阴影，最后做零均值、单位标准差标准化。裁剪可减少
    高光/死黑对统计量的影响，标准化用于抵消曝光、对比度和 gamma 差异。
    """

    gray = ImageOps.grayscale(flatten_rgb(image))
    width, height = gray.size
    scale = float(GROUPING_EDGE) / max(1, width, height)
    size = (max(1, int(round(width * scale))), max(1, int(round(height * scale))))
    if gray.size != size:
        gray = gray.resize(size, Image.Resampling.LANCZOS)

    total = size[0] * size[1]
    histogram = gray.histogram()
    low = _histogram_quantile(histogram, total, GROUPING_CLIP_PERCENT / 100.0)
    high = _histogram_quantile(histogram, total, 1.0 - GROUPING_CLIP_PERCENT / 100.0)
    clipped = [min(high, max(low, float(value))) for value in gray.getdata()]
    mean = math.fsum(clipped) / total
    variance = math.fsum((value - mean) ** 2 for value in clipped) / total
    deviation = math.sqrt(variance)
    if deviation < 1e-6:
        normalized = [0.0] * total
    else:
        normalized = [(value - mean) / deviation for value in clipped]
    result = Image.new("F", size)
    result.putdata(normalized)
    return result


def _dhash(image):
    """64 位 difference hash：比较 9×8 标准化灰度图的横向相邻像素。"""

    gray = image.resize((9, 8), Image.Resampling.LANCZOS)
    pixels = list(gray.getdata())
    bits = 0
    for row_index in range(8):
        row = pixels[row_index * 9:(row_index + 1) * 9]
        for column in range(8):
            bits = (bits << 1) | (1 if row[column] > row[column + 1] else 0)
    return bits


def _ahash(image):
    """64 位 average hash：比较 8×8 标准化灰度图与平均亮度。"""

    gray = image.resize((8, 8), Image.Resampling.LANCZOS)
    pixels = list(gray.getdata())
    average = math.fsum(pixels) / max(1, len(pixels))
    bits = 0
    for value in pixels:
        bits = (bits << 1) | (1 if value >= average else 0)
    return bits


def _correlation_vector(image):
    """从标准化灰度缩略图重采样出零均值、单位范数的向量，内积即 Pearson 相关系数。"""

    sample = image.resize((GROUPING_CORRELATION_EDGE, GROUPING_CORRELATION_EDGE), Image.Resampling.LANCZOS)
    values = [float(value) for value in sample.getdata()]
    mean = math.fsum(values) / max(1, len(values))
    centered = [value - mean for value in values]
    length = math.sqrt(math.fsum(value * value for value in centered))
    if length < 1e-9:
        return tuple(0.0 for _ in centered)
    return tuple(value / length for value in centered)


def _thumbnail_correlation(left, right):
    """两张标准化灰度缩略图的 Pearson 相关系数（-1 到 1）。"""

    if len(left) != len(right) or not left:
        return 0.0
    return max(-1.0, min(1.0, math.fsum(a * b for a, b in zip(left, right))))


def _fingerprint(item):
    name = str(item.get("name") or Path(str(item.get("path", ""))).name)
    image = load_source(str(item.get("path", "")), full=False)
    width, height = image.size
    aspect = float(width) / max(1.0, float(height))
    normalized = _normalize_grayscale(image)
    return {
        "name": name,
        "dhash": _dhash(normalized),
        "ahash": _ahash(normalized),
        "thumbnail": _correlation_vector(normalized),
        "aspect": aspect,
    }


def cmd_group(args):
    """对曝光归一化后的灰度缩略图计算 dHash/aHash/相关系数，并用并查集分组。"""

    items = args.get("items")
    if not isinstance(items, list):
        raise ValueError("items 必须是图片列表")
    total = len(items)
    try:
        d_threshold = int(args.get("dThreshold", 25))
        a_threshold = int(args.get("aThreshold", 30))
        aspect_tolerance = float(args.get("aspectTolerance", 0.10))
        correlation_threshold = float(args.get("correlationThreshold", 0.50))
        requested_workers = int(args.get("workers") or min(4, os.cpu_count() or 2))
    except (TypeError, ValueError) as error:
        raise ValueError("分组阈值或线程数参数无效") from error
    if not 0 <= d_threshold <= 64 or not 0 <= a_threshold <= 64:
        raise ValueError("dHash/aHash 阈值必须在 0–64 之间")
    if not 0 <= aspect_tolerance <= 1:
        raise ValueError("宽高比容差必须在 0–1 之间")
    if not 0 <= correlation_threshold <= 1:
        raise ValueError("相关系数下限必须在 0–1 之间")
    workers = max(1, min(8, requested_workers))

    results = [None] * total
    failed = []
    progress(0, total, "正在读取并预处理图片…")

    def work(position, item):
        try:
            row = _fingerprint(item)
            return position, row, None
        except Exception as error:  # 单张损坏不影响其他图片继续分组
            name = str((item or {}).get("name") or Path(str((item or {}).get("path", ""))).name)
            return position, None, {"name": name, "error": str(error) or error.__class__.__name__}

    done = 0
    if total:
        with ThreadPoolExecutor(max_workers=workers) as pool:
            futures = [pool.submit(work, position, item) for position, item in enumerate(items)]
            for future in as_completed(futures):
                position, row, error = future.result()
                if row is not None:
                    results[position] = row
                else:
                    failed.append(error)
                done += 1
                progress(done, total, "正在预处理图片 {done}/{total}".format(done=done, total=total))

    parent = list(range(total))
    rank = [0] * total

    def find(index):
        while parent[index] != index:
            parent[index] = parent[parent[index]]
            index = parent[index]
        return index

    def union(left, right):
        left_root, right_root = find(left), find(right)
        if left_root == right_root:
            return
        if rank[left_root] < rank[right_root]:
            left_root, right_root = right_root, left_root
        parent[right_root] = left_root
        if rank[left_root] == rank[right_root]:
            rank[left_root] += 1

    progress(total, total, "正在比较标准化灰度指纹并整理分组…")
    for right in range(total):
        right_row = results[right]
        if right_row is None:
            continue
        for left in range(right):
            left_row = results[left]
            if left_row is None:
                continue
            aspect = max(left_row["aspect"], right_row["aspect"], 1e-9)
            if abs(left_row["aspect"] - right_row["aspect"]) / aspect > aspect_tolerance:
                continue
            if (left_row["dhash"] ^ right_row["dhash"]).bit_count() > d_threshold:
                continue
            if (left_row["ahash"] ^ right_row["ahash"]).bit_count() > a_threshold:
                continue
            if _thumbnail_correlation(left_row["thumbnail"], right_row["thumbnail"]) < correlation_threshold - 1e-9:
                continue
            union(left, right)

    grouped = {}
    order = []
    for position, item in enumerate(items):
        root = find(position)
        if root not in grouped:
            grouped[root] = []
            order.append(root)
        grouped[root].append(results[position]["name"] if results[position] else str((item or {}).get("name") or Path(str((item or {}).get("path", ""))).name))

    return {
        "groups": [grouped[root] for root in order],
        "count": len(order),
        "total": total,
        "failed": failed,
        "dThreshold": d_threshold,
        "aThreshold": a_threshold,
        "aspectTolerance": aspect_tolerance,
        "correlationThreshold": correlation_threshold,
    }


def get_font(size):
    size = max(8, int(size))
    for candidate in _FONT_CANDIDATES:
        if not os.path.isfile(candidate):
            continue
        try:
            return ImageFont.truetype(candidate, size)
        except Exception:
            continue
    return ImageFont.load_default()


def _text_width(draw, text, font):
    try:
        return float(draw.textlength(text, font=font))
    except Exception:
        box = draw.textbbox((0, 0), text, font=font)
        return float(box[2] - box[0])


def ellipsize(draw, text, font, max_width):
    if _text_width(draw, text, font) <= max_width:
        return text
    ellipsis = "…"
    if _text_width(draw, ellipsis, font) > max_width:
        ellipsis = "..."
    low, high = 0, len(text)
    best = ellipsis
    while low <= high:
        middle = (low + high) // 2
        candidate = text[:middle].rstrip() + ellipsis
        if _text_width(draw, candidate, font) <= max_width:
            best = candidate
            low = middle + 1
        else:
            high = middle - 1
    return best


def resize_to_long_edge(image, long_edge):
    width, height = image.size
    if width >= height:
        new_w, new_h = long_edge, max(1, round(height * long_edge / width))
    else:
        new_w, new_h = max(1, round(width * long_edge / height)), long_edge
    return image.resize((new_w, new_h), Image.Resampling.LANCZOS)


def encode_image(image, fmt, quality=None):
    fmt = fmt_name(fmt)
    buffer = io.BytesIO()
    if fmt == "JPEG":
        image = flatten_rgb(image)
        q = int(quality) if quality else 100
        q = max(1, min(100, q))
        image.save(
            buffer,
            format="JPEG",
            quality=q,
            subsampling=0 if q >= 95 else 2,
        )
    else:
        if image.mode not in ("RGB", "RGBA"):
            image = flatten_rgb(image)
        image.save(buffer, format="PNG", optimize=True)
    return buffer.getvalue()


def encode_with_limit(image, fmt, max_bytes=None):
    fmt = fmt_name(fmt)
    if fmt == "JPEG":
        if max_bytes:
            low, high = 1, 100
            best_quality, best_data = None, None
            while low <= high:
                middle = (low + high) // 2
                data = encode_image(image, "JPEG", middle)
                if len(data) < max_bytes:
                    best_quality, best_data = middle, data
                    low = middle + 1
                else:
                    high = middle - 1
            if best_data is None:
                best_data = encode_image(image, "JPEG", 1)
            return best_data, best_quality
        return encode_image(image, "JPEG", 100), None
    return encode_image(image, "PNG"), None


def unique_stem(folder, stem, ext):
    folder = Path(folder)
    candidate = f"{stem}{ext}"
    if not (folder / candidate).exists():
        return stem
    index = 1
    while (folder / f"{stem}({index}){ext}").exists():
        index += 1
    return f"{stem}({index})"


def unique_folder(parent, name):
    parent = Path(parent)
    if not (parent / name).exists():
        return parent / name
    index = 1
    while (parent / f"{name}({index})").exists():
        index += 1
    return parent / f"{name}({index})"


def write_new_file(folder, stem, ext, data):
    """以独占创建写文件，避免并发任务覆盖已有文件。"""

    folder = Path(folder)
    folder.mkdir(parents=True, exist_ok=True)
    index = 0
    while True:
        name = f"{stem}{ext}" if index == 0 else f"{stem}({index}){ext}"
        target = folder / name
        try:
            with open(target, "xb") as handle:
                handle.write(data)
            return target
        except FileExistsError:
            index += 1
            if index > 100_000:
                raise RuntimeError("无法为输出文件找到可用名称")


def _save_atomic(image, out, fmt, quality=95):
    out = Path(out)
    out.parent.mkdir(parents=True, exist_ok=True)
    tmp = out.with_name(out.name + f".tmp-{os.getpid()}")
    try:
        if fmt == "JPEG":
            image.save(
                tmp,
                format="JPEG",
                quality=quality,
                subsampling=0,
                optimize=True,
            )
        else:
            image.save(tmp, format="PNG", optimize=True)
        os.replace(tmp, out)
    finally:
        try:
            if tmp.exists():
                tmp.unlink()
        except Exception:
            pass


# ---------------------------------------------------------------------------
# 命令实现
# ---------------------------------------------------------------------------


def cmd_probe(_args):
    return {
        "python": sys.version.split()[0],
        "executable": sys.executable,
        "pillow": getattr(PIL, "__version__", None),
        "rawpy": getattr(rawpy, "__version__", None) if rawpy is not None else None,
        "platform": sys.platform,
    }


def cmd_thumb(args):
    path = Path(str(args["path"]))
    out = Path(str(args["out"]))
    edge = int(args.get("edge") or 640)
    if edge < 32:
        edge = 32
    if edge > 4096:
        edge = 4096

    image = load_source(path, full=False, max_edge=edge)
    out.parent.mkdir(parents=True, exist_ok=True)

    if _has_alpha(image):
        image = image.convert("RGBA")
        image.thumbnail((edge, edge), Image.Resampling.LANCZOS)
        tmp = out.with_name(out.name + f".tmp-{os.getpid()}")
        image.save(tmp, format="PNG", optimize=True)
        os.replace(tmp, out)
        mime = "image/png"
    else:
        image = flatten_rgb(image)
        image.thumbnail((edge, edge), Image.Resampling.LANCZOS)
        tmp = out.with_name(out.name + f".tmp-{os.getpid()}")
        image.save(tmp, format="JPEG", quality=86, optimize=True, progressive=True)
        os.replace(tmp, out)
        mime = "image/jpeg"

    return {"mime": mime, "width": image.width, "height": image.height}


def cmd_image(args):
    path = Path(str(args["path"]))
    out = Path(str(args["out"]))
    edge = int(args.get("edge") or 0)
    out.parent.mkdir(parents=True, exist_ok=True)

    image = load_source(path, full=True, max_edge=edge if edge > 0 else None)
    image = flatten_rgb(image)
    tmp = out.with_name(out.name + f".tmp-{os.getpid()}")
    image.save(tmp, format="JPEG", quality=94, optimize=True)
    os.replace(tmp, out)
    return {"mime": "image/jpeg", "width": image.width, "height": image.height}


def cmd_stitch(args):
    items = list(args.get("items") or [])
    if not items:
        raise ValueError("没有可拼接的图片")
    columns = int(args.get("columns") or 4)
    if columns < 1:
        raise ValueError("拼接列数必须≥1")
    if columns > 100:
        raise ValueError("拼接列数过大")

    fmt = fmt_name(args.get("format") or "PNG")
    out = Path(str(args["out"]))
    count = len(items)
    rows = (count + columns - 1) // columns
    cell = STITCH_WIDTH / columns
    height = int(round(rows * cell)) + STITCH_FOOTER_HEIGHT

    if STITCH_WIDTH * height > STITCH_MAX_PIXELS:
        raise ValueError(
            f"拼接图尺寸过大（{STITCH_WIDTH} × {height} 像素）。"
            "请减少选中数量，或先缩小到列数更多的档位再导出。"
        )

    canvas = Image.new("RGB", (STITCH_WIDTH, height), (28, 28, 30))
    draw = ImageDraw.Draw(canvas)
    name_font = get_font(min(48, max(12, int(cell * 0.045))))
    failed = []

    for position, item in enumerate(items):
        row, col = divmod(position, columns)
        left = int(round(col * cell))
        right = int(round((col + 1) * cell))
        top = int(round(row * cell))
        bottom = int(round((row + 1) * cell))
        width, box_height = right - left, bottom - top
        name = str(item.get("name") or Path(str(item.get("path", ""))).name)

        try:
            image = load_source(
                item["path"],
                full=False,
                max_edge=max(64, int(max(width, box_height) * 1.25)),
            )
            image = flatten_rgb(image)
            src_w, src_h = image.size
            ratio = min(width / src_w, box_height / src_h)
            new_w, new_h = max(1, round(src_w * ratio)), max(1, round(src_h * ratio))
            if (new_w, new_h) != (src_w, src_h):
                image = image.resize((new_w, new_h), Image.Resampling.LANCZOS)
            canvas.paste(
                image,
                (left + (width - new_w) // 2, top + (box_height - new_h) // 2),
            )
        except Exception as error:
            failed.append({"name": name, "error": str(error)})
            print(f"[拼接] 读取失败 {name}: {error}", file=sys.stderr, flush=True)

        bar_height = max(18, int(cell * 0.06))
        bar_top = bottom - bar_height
        if bottom > bar_top and right > left:
            region = canvas.crop((left, bar_top, right, bottom))
            overlay = Image.new("RGB", region.size, (0, 0, 0))
            region = Image.blend(region, overlay, 150 / 255)
            canvas.paste(region, (left, bar_top))
            draw = ImageDraw.Draw(canvas)
            text = ellipsize(draw, name, name_font, max(1, width - 16))
            draw.text(
                (left + 8, bar_top + bar_height / 2),
                text,
                font=name_font,
                fill=(255, 255, 255),
                anchor="lm",
            )
        progress(position + 1, count)

    # 底部署名行：保留原作署名，不覆盖图片格。
    footer_font = get_font(100)
    footer_width = STITCH_WIDTH - 80
    footer_text = ellipsize(draw, STITCH_FOOTER_TEXT, footer_font, footer_width)
    draw.text(
        (40, height - STITCH_FOOTER_HEIGHT / 2),
        footer_text,
        font=footer_font,
        fill=(255, 255, 255),
        anchor="lm",
    )
    _save_atomic(canvas, out, fmt, quality=95)
    return {
        "path": str(out),
        "width": STITCH_WIDTH,
        "height": height,
        "count": count - len(failed),
        "total": count,
        "failed": failed,
    }


def cmd_batch(args):
    items = list(args.get("items") or [])
    if not items:
        raise ValueError("没有可导出的图片")
    out_dir = Path(str(args["outDir"]))
    out_dir.mkdir(parents=True, exist_ok=True)
    fmt = fmt_name(args.get("format") or "JPEG")
    ext = fmt_ext(fmt)
    long_edge = int(args.get("longEdge") or 0)
    max_bytes = int(args.get("maxBytes") or 0) or None
    total = len(items)
    count, failed, files = 0, [], []

    for position, item in enumerate(items, 1):
        name = str(item.get("name") or Path(str(item.get("path", ""))).name)
        try:
            image = load_source(item["path"], full=True)
            if long_edge:
                image = resize_to_long_edge(image, long_edge)
            data, quality = encode_with_limit(image, fmt, max_bytes)
            target = write_new_file(out_dir, Path(name).stem, ext, data)
            files.append(str(target))
            count += 1
        except Exception as error:
            failed.append({"name": name, "error": str(error)})
            print(f"[导出失败] {name}: {error}", file=sys.stderr, flush=True)
        progress(position, total)

    return {
        "count": count,
        "total": total,
        "failed": failed,
        "outDir": str(out_dir),
        "files": files,
    }


def cmd_single(args):
    path = Path(str(args["path"]))
    out_dir = Path(str(args["outDir"]))
    out_stem = str(args.get("outStem") or path.stem).strip()
    if not out_stem:
        raise ValueError("请输入输出文件名")
    fmt = fmt_name(args.get("format") or "JPEG")
    ext = fmt_ext(fmt)
    max_bytes = int(args.get("maxBytes") or 0) or None

    width = int(args["width"])
    height = int(args["height"])
    if width <= 0 or height <= 0:
        raise ValueError("输出分辨率必须为正整数")
    if width > 100_000 or height > 100_000 or width * height > SINGLE_MAX_PIXELS:
        raise ValueError(
            f"输出尺寸过大（{width} × {height}）。请降低分辨率后再导出。"
        )

    x_count = int(args.get("xCount") or 1)
    x_gap = int(args.get("xGap") or 0)
    y_count = int(args.get("yCount") or 1)
    y_gap = int(args.get("yGap") or 0)
    if x_count < 1 or y_count < 1 or x_gap < 0 or y_gap < 0:
        raise ValueError("切片数量需≥1，间隔需≥0")
    if x_count > 1000 or y_count > 1000:
        raise ValueError("切片数量过大（单项最多 1000）")
    slice_w = (width - (x_count - 1) * x_gap) / x_count
    slice_h = (height - (y_count - 1) * y_gap) / y_count
    if slice_w < 1 or slice_h < 1:
        raise ValueError("切片间隔过大，单张尺寸不足 1px，请减小间隔或数量。")

    source = load_source(path, full=True)
    # 未覆盖区域的导出底色随目标格式变化：
    #   PNG -> 透明底（并保留原图自带的透明通道）；
    #   JPG -> 白色底（若原图有透明通道，先按白底合成）。
    if fmt == "PNG":
        if source.mode != "RGBA":
            source = source.convert("RGBA")
        out_fill = (0, 0, 0, 0)
    else:
        if _has_alpha(source):
            rgba = source.convert("RGBA")
            white = Image.new("RGB", rgba.size, (255, 255, 255))
            white.paste(rgba, mask=rgba.getchannel("A"))
            source = white
        elif source.mode != "RGB":
            source = source.convert("RGB")
        out_fill = (255, 255, 255)
    source_w, source_h = source.size

    center = args.get("center") or {}
    try:
        cx = float(center.get("x", source_w / 2))
        cy = float(center.get("y", source_h / 2))
    except (TypeError, ValueError):
        raise ValueError("图片中心坐标无效")
    try:
        scale = float(args.get("scale", 1.0))
        angle = float(args.get("angle", 0.0))
    except (TypeError, ValueError):
        raise ValueError("缩放或旋转参数无效")
    if not all(math.isfinite(v) for v in (cx, cy, scale, angle)) or scale <= 1e-6:
        raise ValueError("缩放比例必须大于 0，变换参数必须为有限数值")

    rect = args.get("rect") or {}
    try:
        rx = float(rect.get("x", 0))
        ry = float(rect.get("y", 0))
        rw = float(rect.get("w", source_w))
        rh = float(rect.get("h", source_h))
    except (TypeError, ValueError):
        raise ValueError("导出区域无效")
    if not all(math.isfinite(v) for v in (rx, ry, rw, rh)) or rw <= 0 or rh <= 0:
        raise ValueError("导出区域必须为有限的正宽高")

    # 输出像素 (u,v) -> 场景坐标 -> 逆变换回原图像素；旋转正方向与原版一致（屏幕顺时针）。
    theta = math.radians(angle)
    cos_t, sin_t = math.cos(theta), math.sin(theta)
    scale_x = rw / width
    scale_y = rh / height
    a = cos_t * scale_x / scale
    b = sin_t * scale_y / scale
    d = -sin_t * scale_x / scale
    e = cos_t * scale_y / scale
    ox, oy = rx - cx, ry - cy
    c = (cos_t * ox + sin_t * oy) / scale + source_w / 2
    f = (-sin_t * ox + cos_t * oy) / scale + source_h / 2

    rendered = source.transform(
        (width, height),
        Image.Transform.AFFINE,
        (a, b, c, d, e, f),
        resample=Image.Resampling.BICUBIC,
        fillcolor=out_fill,
    )

    sliced = x_count != 1 or y_count != 1
    if sliced:
        target_dir = unique_folder(out_dir, path.stem)
        target_dir.mkdir(parents=True, exist_ok=False)
    else:
        target_dir = out_dir
        target_dir.mkdir(parents=True, exist_ok=True)

    pieces = []
    failed = []
    for row in range(y_count):
        for col in range(x_count):
            left = max(0, min(width - 1, round((slice_w + x_gap) * col)))
            top = max(0, min(height - 1, round((slice_h + y_gap) * row)))
            right = min(width, round(left + slice_w))
            bottom = min(height, round(top + slice_h))
            if right <= left or bottom <= top:
                continue
            base = f"{out_stem}_slice_{row * x_count + col}" if sliced else out_stem
            try:
                piece = rendered.crop((left, top, right, bottom))
                data, _quality = encode_with_limit(piece, fmt, max_bytes)
                target = write_new_file(target_dir, base, ext, data)
                pieces.append(str(target))
            except Exception as error:
                failed.append({"name": base, "error": str(error)})
            progress(len(pieces) + len(failed), x_count * y_count)

    return {
        "count": len(pieces),
        "failed": failed,
        "targetDir": str(target_dir),
        "files": pieces,
        "width": width,
        "height": height,
        "sourceWidth": source_w,
        "sourceHeight": source_h,
    }


# ---------------------------------------------------------------------------
# 回收站（Windows）
# ---------------------------------------------------------------------------

_FO_DELETE = 0x0003
_FOF_SILENT = 0x0004
_FOF_NOCONFIRMATION = 0x0010
_FOF_ALLOWUNDO = 0x0040
_FOF_NOERRORUI = 0x0400
_SHFILEOPSTRUCTW = None

try:
    from ctypes import wintypes as _wt

    class _SHFILEOPSTRUCTW(ctypes.Structure):
        _fields_ = [
            ("hwnd", _wt.HWND),
            ("wFunc", _wt.UINT),
            ("pFrom", _wt.LPCWSTR),
            ("pTo", _wt.LPCWSTR),
            ("fFlags", ctypes.c_uint16),
            ("fAnyOperationsAborted", _wt.BOOL),
            ("hNameMappings", ctypes.c_void_p),
            ("lpszProgressTitle", _wt.LPCWSTR),
        ]

    _SHFILEOPSTRUCTW = _SHFILEOPSTRUCTW
except Exception:
    _SHFILEOPSTRUCTW = None


def _shell_delete_to_recycle_bin(paths):
    if _SHFILEOPSTRUCTW is None or os.name != "nt":
        raise RuntimeError("当前系统不支持原生回收站操作")
    p_from = "\0".join(os.path.abspath(str(p)) for p in paths) + "\0\0"
    operation = _SHFILEOPSTRUCTW()
    operation.hwnd = None
    operation.wFunc = _FO_DELETE
    operation.pFrom = p_from
    operation.pTo = None
    operation.fFlags = (
        _FOF_ALLOWUNDO | _FOF_NOCONFIRMATION | _FOF_SILENT | _FOF_NOERRORUI
    )
    operation.fAnyOperationsAborted = False
    function = ctypes.windll.shell32.SHFileOperationW
    function.argtypes = [ctypes.POINTER(_SHFILEOPSTRUCTW)]
    function.restype = ctypes.c_int
    result = function(ctypes.byref(operation))
    return result == 0 and not bool(operation.fAnyOperationsAborted)


def _powershell_recycle(paths):
    if os.name != "nt":
        return False
    joined = ",".join("'" + str(p).replace("'", "''") + "'" for p in paths)
    script = (
        "Add-Type -AssemblyName Microsoft.VisualBasic; "
        f"@({joined}) | ForEach-Object {{ "
        "[Microsoft.VisualBasic.FileIO.FileSystem]::"
        "DeleteFile($_, 'OnlyErrorDialogs', 'SendToRecycleBin') }"
    )
    try:
        proc = subprocess.run(
            ["powershell", "-NoProfile", "-NonInteractive", "-Command", script],
            capture_output=True,
            text=True,
        )
        return proc.returncode == 0
    except Exception as error:
        print(f"[回收站] PowerShell 备用方案失败：{error}", file=sys.stderr)
        return False


def cmd_recycle(args):
    paths = [str(p) for p in (args.get("paths") or [])]
    if not paths:
        raise ValueError("没有可移入回收站的文件")
    if os.name != "nt":
        raise RuntimeError("移动到回收站目前仅支持 Windows")

    existing = [p for p in paths if os.path.isfile(p)]
    missing = [Path(p).name for p in paths if not os.path.isfile(p)]
    if existing:
        try:
            ok = _shell_delete_to_recycle_bin(existing)
        except Exception as error:
            print(f"[原生删除异常] {error}", file=sys.stderr)
            ok = False
        remaining = [p for p in existing if os.path.isfile(p)]
        if (not ok or remaining) and remaining:
            _powershell_recycle(remaining)

    failed = [
        {"name": Path(p).name, "error": "文件未能移入回收站"}
        for p in paths
        if os.path.isfile(p)
    ]
    failed.extend(
        {"name": name, "error": "文件不存在（可能已被移动）"} for name in missing
    )
    deleted = len(paths) - len(failed)
    if deleted > 0:
        progress(deleted, len(paths))
    return {
        "count": deleted,
        "total": len(paths),
        "failed": failed,
        "recycled": [Path(p).name for p in paths if not os.path.isfile(p) and Path(p).name not in missing],
    }


COMMANDS = {
    "probe": cmd_probe,
    "thumb": cmd_thumb,
    "image": cmd_image,
    "stitch": cmd_stitch,
    "batch": cmd_batch,
    "single": cmd_single,
    "recycle": cmd_recycle,
    "group": cmd_group,
    "capture_times": cmd_capture_times,
    "face_probe": lambda args: __import__("face_grouping").probe_face_grouping(args),
    "face_group": lambda args: __import__("face_grouping").run_face_grouping(args, progress),
}


def main():
    if len(sys.argv) < 2:
        emit({"type": "error", "message": "缺少命令名"})
        return 2
    command = sys.argv[1]
    handler = COMMANDS.get(command)
    if handler is None:
        emit({"type": "error", "message": "未知命令：" + command})
        return 2

    try:
        raw = sys.stdin.buffer.read().decode("utf-8-sig")
        args = json.loads(raw) if raw.strip() else {}
        if not isinstance(args, dict):
            raise ValueError("参数必须是 JSON 对象")
        result = handler(args)
        emit({"type": "result", "data": result})
        return 0
    except Exception as error:
        print(traceback.format_exc(), file=sys.stderr, flush=True)
        emit({"type": "error", "message": str(error)})
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
