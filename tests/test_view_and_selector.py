#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""无界面图像服务的端到端自测（仅依赖临时目录，不修改用户文件）。"""

from __future__ import annotations

import json
import math
import os
import subprocess
import sys
import tempfile
import unittest
from datetime import datetime
from pathlib import Path

from PIL import Image, ImageDraw, ImageEnhance

ROOT = Path(__file__).resolve().parents[1]
HELPER = ROOT / "lib" / "view_and_selector.py"
PYTHON = sys.executable
sys.path.insert(0, str(ROOT / "lib"))
import view_and_selector as helper_module  # noqa: E402


def run_helper(command, payload, expect_ok=True):
    proc = subprocess.run(
        [PYTHON, str(HELPER), command],
        input=json.dumps(payload, ensure_ascii=False).encode("utf-8"),
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        check=False,
    )
    lines = [line for line in proc.stdout.decode("utf-8").splitlines() if line.strip()]
    events = []
    for line in lines:
        try:
            events.append(json.loads(line))
        except json.JSONDecodeError:
            continue
    result = next((event for event in reversed(events) if event.get("type") == "result"), None)
    error = next((event for event in reversed(events) if event.get("type") == "error"), None)
    if expect_ok:
        if proc.returncode != 0 or result is None:
            raise AssertionError(
                f"{command} 失败：exit={proc.returncode} error={error} stderr={proc.stderr.decode('utf-8', 'replace')[-2000:]}"
            )
        return result["data"], events
    if result is not None and proc.returncode == 0:
        raise AssertionError(f"{command} 应当失败，却返回成功")
    return error, events


class ViewAndSelectorHelperTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.temp = tempfile.TemporaryDirectory(prefix="photo-view-and-selector-test-")
        cls.root = Path(cls.temp.name)
        cls.src = cls.root / "source"
        cls.src.mkdir()

        # 两张不同尺寸/方向的普通图片，外加带透明的 PNG。
        cls.jpg = cls.src / "a_red.jpg"
        image = Image.new("RGB", (1200, 800), (220, 30, 30))
        draw = ImageDraw.Draw(image)
        draw.rectangle((0, 0, 200, 800), fill=(10, 200, 40))
        image.save(cls.jpg, quality=92)

        cls.tall = cls.src / "b_tall.png"
        image = Image.new("RGBA", (600, 900), (20, 80, 230, 255))
        ImageDraw.Draw(image).ellipse((100, 100, 500, 500), fill=(255, 255, 255, 255))
        image.save(cls.tall)

        cls.transparent = cls.src / "c_alpha.png"
        image = Image.new("RGBA", (400, 200), (0, 0, 0, 0))
        ImageDraw.Draw(image).rectangle((50, 50, 350, 150), fill=(240, 180, 20, 255))
        image.save(cls.transparent)

        cls.rotated = cls.src / "d_exif.jpg"
        image = Image.new("RGB", (320, 160), (120, 20, 180))
        exif = image.getexif()
        exif[0x0112] = 6  # 顺时针 90 度
        image.save(cls.rotated, exif=exif)

        cls.raw_like = cls.src / "e_unsupported.raw"
        cls.raw_like.write_bytes(b"not a real raw")

    @classmethod
    def tearDownClass(cls):
        cls.temp.cleanup()

    def test_probe_reports_pillow_and_rawpy(self):
        data, _ = run_helper("probe", {})
        self.assertTrue(data.get("pillow"))
        self.assertIn("python", data)
        self.assertIn("rawpy", data)

    def test_thumb_jpeg_downscales_and_preserves_ratio(self):
        out = self.root / "thumb.jpg.cache"
        data, _ = run_helper("thumb", {"path": str(self.jpg), "out": str(out), "edge": 300})
        self.assertEqual(data["mime"], "image/jpeg")
        self.assertLessEqual(max(data["width"], data["height"]), 300)
        self.assertEqual((data["width"], data["height"]), (300, 200))
        with Image.open(out) as image:
            self.assertEqual(image.size, (300, 200))

    def test_thumb_alpha_keeps_png(self):
        out = self.root / "thumb-alpha.cache"
        data, _ = run_helper("thumb", {"path": str(self.transparent), "out": str(out), "edge": 200})
        self.assertEqual(data["mime"], "image/png")
        with Image.open(out) as image:
            self.assertEqual(image.mode, "RGBA")
            self.assertEqual(image.size, (200, 100))

    def test_image_exif_orientation_is_applied(self):
        out = self.root / "exif-full.cache"
        data, _ = run_helper("image", {"path": str(self.rotated), "out": str(out), "edge": 0})
        self.assertEqual((data["width"], data["height"]), (160, 320))
        with Image.open(out) as image:
            self.assertEqual(image.size, (160, 320))

    def test_stitch_layout_and_footer(self):
        out = self.root / "collage.png"
        items = [{"path": str(p), "name": p.name} for p in (self.jpg, self.tall, self.transparent)]
        data, events = run_helper("stitch", {"items": items, "columns": 2, "format": "PNG", "out": str(out)})
        self.assertEqual(data["width"], 3840)
        self.assertEqual(data["height"], 3840 + 200)
        self.assertEqual(data["count"], 3)
        self.assertEqual(len([e for e in events if e.get("type") == "progress"]), 3)
        with Image.open(out) as image:
            self.assertEqual(image.size, (3840, 4040))
            # 图片格按行填充：第 1 行 2 张，第 2 行 1 张。
            self.assertEqual(image.getpixel((100, 100)), (28, 28, 30))  # 缩略图居中留边
            self.assertNotEqual(image.getpixel((480, 480))[0], 28)

    def test_stitch_too_large_is_rejected(self):
        out = self.root / "too-large.png"
        items = [{"path": str(self.jpg), "name": self.jpg.name}] * 11
        # columns=1：11 行每行 3840 像素高，会超过 1.5 亿像素。
        error, _ = run_helper("stitch", {"items": items, "columns": 1, "format": "PNG", "out": str(out)}, expect_ok=False)
        self.assertIsNotNone(error)
        self.assertIn("过大", error["message"])
        self.assertFalse(out.exists())

    def test_batch_export_resize_and_unique_names(self):
        out_dir = self.root / "batch"
        items = [{"path": str(p), "name": p.name} for p in (self.jpg, self.tall, self.rotated)]
        data, _ = run_helper("batch", {
            "items": items, "outDir": str(out_dir), "format": "JPEG", "longEdge": 300, "maxBytes": 80000,
        })
        self.assertEqual(data["count"], 3)
        self.assertEqual(data["failed"], [])
        first = Path(data["files"][0])
        self.assertEqual(first.name, "a_red.jpg")
        with Image.open(first) as image:
            self.assertEqual(max(image.size), 300)
        self.assertLessEqual(first.stat().st_size, 80000)

        # 再导出一次：不覆盖旧文件，逐个追加序号。
        data2, _ = run_helper("batch", {
            "items": items[:1], "outDir": str(out_dir), "format": "JPEG", "longEdge": 300,
        })
        self.assertEqual(Path(data2["files"][0]).name, "a_red(1).jpg")
        self.assertTrue(Path(data2["files"][0]).is_file())

    def test_batch_export_png_ignores_size_limit(self):
        out_dir = self.root / "batch-png"
        items = [{"path": str(self.transparent), "name": self.transparent.name}]
        data, _ = run_helper("batch", {
            "items": items, "outDir": str(out_dir), "format": "PNG", "longEdge": 320, "maxBytes": 1,
        })
        self.assertEqual(data["count"], 1)
        with Image.open(data["files"][0]) as image:
            self.assertEqual(image.size, (320, 160))

    def test_single_identity_and_slices(self):
        out_dir = self.root / "single"
        args = {
            "path": str(self.jpg), "outDir": str(out_dir), "outStem": "custom",
            "format": "PNG", "width": 100, "height": 80,
            "xCount": 2, "xGap": 10, "yCount": 2, "yGap": 10,
            "center": {"x": 600, "y": 400}, "scale": 1, "angle": 0,
            "rect": {"x": 0, "y": 0, "w": 1200, "h": 800},
        }
        data, _ = run_helper("single", args)
        self.assertEqual(data["count"], 4)
        self.assertEqual(data["failed"], [])
        self.assertEqual((data["width"], data["height"]), (100, 80))
        folder = Path(data["targetDir"])
        self.assertEqual(folder.name, "a_red")
        names = sorted(Path(p).name for p in data["files"])
        self.assertEqual(names, ["custom_slice_0.png", "custom_slice_1.png", "custom_slice_2.png", "custom_slice_3.png"])
        with Image.open(folder / "custom_slice_0.png") as image:
            self.assertLessEqual(abs(image.width - 45), 1)
            self.assertLessEqual(abs(image.height - 35), 1)
            pixel = image.getpixel((0, 0))
            red, green, blue = pixel[:3]
            if len(pixel) == 4:
                self.assertEqual(pixel[3], 255)
            self.assertLessEqual(abs(red - 10), 3)
            self.assertLessEqual(abs(green - 200), 3)
            self.assertLessEqual(abs(blue - 40), 3)

        # 再切一次：新文件夹追加 (1)，不覆盖已有切片。
        data2, _ = run_helper("single", args)
        self.assertEqual(Path(data2["targetDir"]).name, "a_red(1)")

        # 不切片：直接在输出文件夹落盘，同名自动追加 (1)。
        args2 = dict(args)
        args2.update({"width": 120, "height": 80, "xCount": 1, "xGap": 0, "yCount": 1, "yGap": 0})
        first, _ = run_helper("single", args2)
        second, _ = run_helper("single", args2)
        self.assertEqual(Path(first["files"][0]).name, "custom.png")
        self.assertEqual(Path(second["files"][0]).name, "custom(1).png")

    def test_single_missing_coverage_uses_transparent_png_and_white_jpg(self):
        out_dir = self.root / "single-transform"
        base = {
            "path": str(self.jpg), "outDir": str(out_dir),
            "width": 200, "height": 200, "xCount": 1, "xGap": 0, "yCount": 1, "yGap": 0,
            "center": {"x": 600, "y": 400}, "scale": 0.25, "angle": 90,
            "rect": {"x": 500, "y": 200, "w": 200, "h": 200},
        }
        # 旋转后原图约为 200×300，纵向只覆盖场景 y=250..550，
        # 导出区域 y=200..400 的上半部分必有未覆盖区域。
        png_args = dict(base, format="PNG", outStem="rot-png")
        png_data, _ = run_helper("single", png_args)
        self.assertEqual(png_data["count"], 1)
        with Image.open(png_data["files"][0]) as image:
            self.assertEqual(image.size, (200, 200))
            self.assertEqual(image.mode, "RGBA")
            self.assertEqual(image.getpixel((100, 2))[3], 0)  # PNG 未覆盖处透明
            self.assertGreater(image.getpixel((100, 197))[3], 0)  # 已覆盖处保留图像

        jpg_args = dict(base, format="JPG", outStem="rot-jpg")
        jpg_data, _ = run_helper("single", jpg_args)
        self.assertEqual(jpg_data["count"], 1)
        with Image.open(jpg_data["files"][0]) as image:
            self.assertEqual(image.size, (200, 200))
            self.assertEqual(image.mode, "RGB")
            self.assertTrue(all(channel >= 250 for channel in image.getpixel((100, 2))))  # JPG 未覆盖处白底
            self.assertNotEqual(image.getpixel((100, 197)), (255, 255, 255))

    def test_validation_errors_are_structured(self):
        error, _ = run_helper("single", {
            "path": str(self.jpg), "outDir": str(self.root / "bad"), "format": "PNG",
            "width": 20, "height": 20, "xCount": 3, "xGap": 10, "yCount": 1, "yGap": 0,
        }, expect_ok=False)
        self.assertIsNotNone(error)
        self.assertIn("切片间隔", error["message"])

        error, _ = run_helper("thumb", {"path": str(self.root / "missing.jpg"), "out": str(self.root / "x"), "edge": 100}, expect_ok=False)
        self.assertIsNotNone(error)

    def test_unknown_command(self):
        proc = subprocess.run(
            [PYTHON, str(HELPER), "nope"], input=b"{}", stdout=subprocess.PIPE, stderr=subprocess.PIPE,
        )
        self.assertNotEqual(proc.returncode, 0)
        self.assertIn("error", proc.stdout.decode("utf-8"))

    def test_group_fingerprints_union_find_and_invalid_items(self):
        folder = self.root / "grouping"
        folder.mkdir()
        base = Image.new("RGB", (320, 240))
        draw = ImageDraw.Draw(base)
        for x in range(320):
            draw.line((x, 0, x, 240), fill=(20 + x % 100, 60 + (x // 2) % 120, 180 - x // 4))
        draw.ellipse((80, 50, 240, 210), outline=(250, 240, 50), width=12)
        draw.rectangle((20, 20, 90, 90), fill=(220, 40, 70))
        original = folder / "original.png"
        base.save(original)
        similar = folder / "similar.jpg"
        base.resize((160, 120), Image.Resampling.LANCZOS).save(similar, quality=78)
        other = folder / "other.png"
        different = Image.new("RGB", (320, 240), (20, 25, 30))
        ImageDraw.Draw(different).line((20, 220, 300, 20), fill=(250, 250, 250), width=18)
        different.save(other)
        missing = folder / "missing.png"

        items = [{"path": str(path), "name": path.name} for path in (original, similar, other, missing)]
        data, events = run_helper("group", {"items": items, "workers": 2})
        self.assertEqual(data["total"], 4)
        self.assertEqual(data["count"], len(data["groups"]))
        flattened = [name for group in data["groups"] for name in group]
        self.assertCountEqual(flattened, ["original.png", "similar.jpg", "other.png", "missing.png"])
        by_name = {name: index for index, group in enumerate(data["groups"]) for name in group}
        self.assertEqual(by_name["original.png"], by_name["similar.jpg"])
        self.assertNotEqual(by_name["original.png"], by_name["other.png"])
        self.assertIn("missing.png", flattened)
        self.assertTrue(any(item["name"] == "missing.png" for item in data["failed"]))
        self.assertTrue(any(event.get("type") == "progress" for event in events))

    def test_group_normalization_is_grayscale_aspect_preserving_and_standardized(self):
        landscape = Image.new("RGB", (400, 200), (30, 60, 120))
        draw = ImageDraw.Draw(landscape)
        for x in range(0, 400, 10):
            draw.rectangle((x, 20 + x // 8, x + 9, 180), fill=(30 + x // 2, 80, 220 - x // 3))
        normalized = helper_module._normalize_grayscale(landscape)
        self.assertEqual(normalized.mode, "F")
        self.assertEqual(normalized.size, (64, 32), "the 2:1 aspect ratio must be preserved")
        values = [float(value) for value in normalized.getdata()]
        mean = math.fsum(values) / len(values)
        deviation = math.sqrt(math.fsum((value - mean) ** 2 for value in values) / len(values))
        self.assertAlmostEqual(mean, 0.0, places=5)
        self.assertAlmostEqual(deviation, 1.0, places=5)
        self.assertEqual(helper_module._normalize_grayscale(Image.new("RGB", (100, 200))).size, (32, 64))

    def test_group_thresholds_handle_exposure_and_loosen_similarity(self):
        folder = self.root / "grouping-tiers"
        folder.mkdir()
        width, height = 320, 240
        base = Image.new("RGB", (width, height), (30, 60, 100))
        draw = ImageDraw.Draw(base)
        for x in range(width):
            draw.line((x, 0, x, height), fill=(20 + x % 100, 60 + (x // 2) % 120, 180 - x // 4))
        draw.ellipse((80, 50, 240, 210), outline=(250, 240, 50), width=12)
        draw.rectangle((20, 20, 90, 90), fill=(220, 40, 70))
        draw.rectangle((200, 120, 280, 220), fill=(30, 180, 80))
        local = base.copy()
        pixels = local.load()
        for y in range(height):
            for x in range(width):
                red, green, blue = pixels[x, y]
                lift = int(90 * max(0, 1 - ((x - 160) ** 2 + (y - 130) ** 2) ** 0.5 / 180))
                pixels[x, y] = (min(255, red + lift), min(255, green + lift), min(255, blue + lift))
        different = Image.new("RGB", (width, height), (20, 25, 30))
        ImageDraw.Draw(different).line((20, 220, 300, 20), fill=(250, 250, 250), width=18)
        variants = {
            "original.png": base,
            "gamma.png": base.point(lambda value: int(255 * ((value / 255) ** 0.3))),
            "contrast.png": ImageEnhance.Contrast(base).enhance(1.6),
            "bright.png": ImageEnhance.Brightness(base).enhance(1.5),
            "local.png": local,
            "different.png": different,
        }
        items = []
        for name, image in variants.items():
            path = folder / name
            image.save(path)
            items.append({"path": str(path), "name": name})

        def group_of(groups, name):
            return next(index for index, group in enumerate(groups) if name in group)

        tiers = {
            "tight": {"dThreshold": 4, "aThreshold": 6, "aspectTolerance": 0.02, "correlationThreshold": 0.92},
            "balanced": {"dThreshold": 6, "aThreshold": 8, "aspectTolerance": 0.04, "correlationThreshold": 0.80},
            "permissive": {"dThreshold": 10, "aThreshold": 12, "aspectTolerance": 0.08, "correlationThreshold": 0.62},
        }
        results = {}
        for tier, thresholds in tiers.items():
            data, _ = run_helper("group", {"items": items, "workers": 2, **thresholds})
            results[tier] = data
            for key, value in thresholds.items():
                self.assertEqual(data[key], value)

        medium = results["balanced"]["groups"]
        for name in ("original.png", "gamma.png", "contrast.png", "bright.png"):
            self.assertEqual(group_of(medium, "original.png"), group_of(medium, name))
        self.assertNotEqual(group_of(medium, "original.png"), group_of(medium, "local.png"))
        self.assertNotEqual(group_of(medium, "original.png"), group_of(medium, "different.png"))

        high = results["tight"]["groups"]
        self.assertNotEqual(group_of(high, "original.png"), group_of(high, "gamma.png"))
        low = results["permissive"]["groups"]
        self.assertEqual(group_of(low, "original.png"), group_of(low, "local.png"))
        self.assertNotEqual(group_of(low, "original.png"), group_of(low, "different.png"))

    def test_group_defaults_match_the_new_standard_tier(self):
        data, _ = run_helper("group", {"items": []})
        self.assertEqual({key: data[key] for key in (
            "dThreshold", "aThreshold", "aspectTolerance", "correlationThreshold",
        )}, {"dThreshold": 25, "aThreshold": 30, "aspectTolerance": 0.10, "correlationThreshold": 0.50})

    def test_group_rejects_out_of_range_thresholds(self):
        for payload, text in [
            ({"dThreshold": 65}, "dHash/aHash"),
            ({"aThreshold": -1}, "dHash/aHash"),
            ({"aspectTolerance": 1.1}, "宽高比"),
            ({"correlationThreshold": -0.1}, "相关系数"),
        ]:
            error, _ = run_helper("group", {"items": [], **payload}, expect_ok=False)
            self.assertIsNotNone(error)
            self.assertIn(text, error["message"])

    def test_capture_times_prefers_exif_original_and_includes_sortable_timestamp(self):
        with tempfile.TemporaryDirectory(prefix="photo-sort-time-") as tmp:
            folder = Path(tmp)
            cases = [
                ("original.jpg", {306: "2001:02:03 04:05:06", 36868: "2021:04:05 06:07:08", 36867: "2020:03:04 05:06:07"}, "20200304050607", "exif-original"),
                ("digitized.jpg", {306: "2001:02:03 04:05:06", 36868: "2021:04:05 06:07:08"}, "20210405060708", "exif-digitized"),
                ("datetime.jpg", {306: "2001:02:03 04:05:06"}, "20010203040506", "exif-datetime"),
            ]
            items = []
            for name, tags, _, _ in cases:
                path = folder / name
                exif = Image.Exif()
                for tag, value in tags.items():
                    exif[tag] = value
                Image.new("RGB", (24, 24), "red").save(path, exif=exif, quality=90)
                items.append({"path": str(path), "name": name})
            data, events = run_helper("capture_times", {"items": items})
            self.assertEqual([row["time"] for row in data["items"]], [row[2] for row in cases])
            self.assertEqual([row["source"] for row in data["items"]], [row[3] for row in cases])
            self.assertTrue(all(isinstance(row["timeMs"], int) for row in data["items"]))
            self.assertEqual(
                [row["timeMs"] for row in data["items"]],
                [int(datetime.strptime(row[2], "%Y%m%d%H%M%S").timestamp() * 1000) for row in cases],
            )
            self.assertEqual(data["counts"]["exif-original"], 1)
            self.assertEqual(data["counts"]["exif-digitized"], 1)
            self.assertEqual(data["counts"]["exif-datetime"], 1)
            self.assertTrue(any(event.get("type") == "progress" for event in events))
            for name in (row[0] for row in cases):
                self.assertTrue((folder / name).is_file(), "reading metadata must not modify any file")

    def test_capture_times_falls_back_to_mtime_when_exif_is_missing_or_invalid(self):
        with tempfile.TemporaryDirectory(prefix="photo-sort-time-fallback-") as tmp:
            folder = Path(tmp)
            timestamp = 1700000123
            expected = datetime.fromtimestamp(timestamp).strftime("%Y%m%d%H%M%S")
            expected_ms = int(datetime.fromtimestamp(timestamp).timestamp() * 1000)
            missing = folder / "no-exif.png"
            Image.new("RGB", (24, 24), "blue").save(missing)
            os.utime(missing, (timestamp, timestamp))
            invalid = folder / "invalid.jpg"
            exif = Image.Exif()
            exif[36867] = "0000:00:00 00:00:00"
            Image.new("RGB", (24, 24), "green").save(invalid, exif=exif, quality=90)
            os.utime(invalid, (timestamp, timestamp))
            data, _ = run_helper("capture_times", {"items": [
                {"path": str(missing), "name": "no-exif.png"},
                {"path": str(invalid), "name": "invalid.jpg"},
            ]})
            for row in data["items"]:
                self.assertEqual(row["time"], expected)
                self.assertEqual(row["timeMs"], expected_ms)
                self.assertEqual(row["source"], "file-mtime")
                self.assertRegex(row["time"], r"^\d{14}$")
            self.assertEqual(data["counts"]["file-mtime"], 2)


if __name__ == "__main__":
    unittest.main(verbosity=2)
