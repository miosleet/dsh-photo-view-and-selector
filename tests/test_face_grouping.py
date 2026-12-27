#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""人物分组聚类逻辑测试（不需要模型权重，纯向量验证 ArcFace/ReID/连续拍摄约束）。"""

from __future__ import annotations

import math
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "lib"))

try:
    import numpy as np
    import face_grouping as fg
except Exception as error:  # pragma: no cover - 可选依赖未安装时跳过
    np = None
    fg = None
    IMPORT_ERROR = error
else:
    IMPORT_ERROR = None


PARAMS = {
    "faceThreshold": 0.45,
    "bodyReidThreshold": 0.65,
    "continuityEnabled": True,
    "continuityMaxGap": 5,
    "continuityThreshold": 0.50,
}


@unittest.skipIf(fg is None, "需要 numpy 才能运行人物分组向量测试")
class FaceGroupingTests(unittest.TestCase):
    def test_arcface_clusters_same_person_and_never_merges_two_faces_in_one_photo(self):
        def vec(*values):
            return fg._unit(values)

        faces = [
            {"photo": 0, "bbox": [0, 0, 10, 10], "score": .9, "quality": 9, "embedding": vec(1, 0, 0, 0)},
            {"photo": 1, "bbox": [0, 0, 10, 10], "score": .9, "quality": 9, "embedding": vec(.98, .02, 0, 0)},
            {"photo": 2, "bbox": [0, 0, 10, 10], "score": .9, "quality": 9, "embedding": vec(.97, .03, 0, 0)},
            {"photo": 3, "bbox": [0, 0, 10, 10], "score": .9, "quality": 9, "embedding": vec(0, 1, 0, 0)},
            {"photo": 3, "bbox": [20, 0, 30, 10], "score": .9, "quality": 9, "embedding": vec(0, 1, 0, 0)},
        ]
        items = [{"name": f"{index}.jpg"} for index in range(4)]
        result = fg.build_face_groups(faces, [], 4, items, PARAMS)
        groups = result["groups"]
        self.assertEqual(len(groups), 3)
        self.assertEqual(groups[0]["photos"], ["0.jpg", "1.jpg", "2.jpg"])
        self.assertTrue(groups[0]["evidence"]["0.jpg"]["methods"] == ["face"])
        two_faces_same_photo = [group for group in groups if group["photos"] == ["3.jpg"]]
        self.assertEqual(len(two_faces_same_photo), 2)
        self.assertTrue(all(group["provisional"] is False for group in groups))

    def test_body_reid_attaches_back_view_to_face_identity(self):
        e1, e2 = fg._unit([1, 0, 0, 0]), fg._unit([0, 1, 0, 0])
        mixed = fg._unit([.8, .6, 0, 0])
        faces = [{"photo": 0, "bbox": [20, 10, 60, 50], "score": .9, "quality": 16, "embedding": e1}]
        bodies = [
            {"photo": 0, "bbox": [0, 0, 100, 200], "score": .9, "quality": 30, "embedding": e1},
            {"photo": 1, "bbox": [0, 0, 100, 200], "score": .9, "quality": 30, "embedding": mixed},
            {"photo": 2, "bbox": [0, 0, 100, 200], "score": .9, "quality": 30, "embedding": e2},
        ]
        items = [{"name": f"{index}.jpg"} for index in range(3)]
        result = fg.build_face_groups(faces, bodies, 3, items, {**PARAMS, "continuityEnabled": False})
        groups = result["groups"]
        self.assertEqual(groups[0]["photos"], ["0.jpg", "1.jpg"])
        self.assertEqual(groups[0]["evidence"]["0.jpg"]["methods"], ["face", "body"])
        self.assertEqual(groups[0]["evidence"]["1.jpg"]["methods"], ["body"])
        self.assertTrue(groups[1]["provisional"])
        self.assertEqual(groups[1]["photos"], ["2.jpg"])

    def test_continuity_fills_back_view_between_same_arcface_anchors(self):
        anchor = fg._unit([1, 0, 0, 0])
        middle = fg._unit([.55, math.sqrt(1 - .55 ** 2), 0, 0])
        faces = [
            {"photo": 0, "bbox": [10, 10, 50, 50], "score": .93, "quality": 18, "embedding": anchor},
            {"photo": 4, "bbox": [10, 10, 50, 50], "score": .91, "quality": 18, "embedding": anchor},
        ]
        bodies = [
            {"photo": 0, "bbox": [0, 0, 100, 200], "score": .9, "quality": 30, "embedding": anchor},
            {"photo": 4, "bbox": [0, 0, 100, 200], "score": .9, "quality": 30, "embedding": anchor},
        ]
        bodies += [
            {"photo": index, "bbox": [0, 0, 100, 200], "score": .9, "quality": 30, "embedding": middle}
            for index in (1, 2, 3)
        ]
        items = [{"name": f"{index}.jpg"} for index in range(5)]
        result = fg.build_face_groups(faces, bodies, 5, items, PARAMS)
        self.assertEqual(len(result["groups"]), 1)
        group = result["groups"][0]
        self.assertEqual(group["photos"], [f"{index}.jpg" for index in range(5)])
        self.assertEqual(group["evidence"]["1.jpg"]["methods"], ["continuity"])
        self.assertEqual(result["stats"]["continuityAssignments"], 3)
        self.assertEqual(result["continuity"][0]["leftAnchor"], "0.jpg")
        self.assertEqual(result["continuity"][0]["rightAnchor"], "4.jpg")

    def test_continuity_does_not_assign_across_a_different_face_or_beyond_max_gap(self):
        a, b = fg._unit([1, 0, 0, 0]), fg._unit([0, 1, 0, 0])
        faces = [
            {"photo": 0, "bbox": [10, 10, 50, 50], "score": .9, "quality": 18, "embedding": a},
            {"photo": 2, "bbox": [10, 10, 50, 50], "score": .9, "quality": 18, "embedding": b},
            {"photo": 4, "bbox": [10, 10, 50, 50], "score": .9, "quality": 18, "embedding": a},
        ]
        bodies = [
            {"photo": index, "bbox": [0, 0, 100, 200], "score": .9, "quality": 30, "embedding": a}
            for index in range(5)
        ]
        items = [{"name": f"{index}.jpg"} for index in range(5)]
        result = fg.build_face_groups(faces, bodies, 5, items, PARAMS)
        a_group = next(group for group in result["groups"] if "0.jpg" in group["photos"])
        self.assertNotIn("2.jpg", a_group["photos"])
        self.assertEqual(a_group["photos"], ["0.jpg", "1.jpg", "3.jpg", "4.jpg"])
        self.assertEqual(result["stats"]["continuityAssignments"], 2)
        long_faces = [faces[0], {**faces[2], "photo": 8}]
        soft = fg._unit([.55, math.sqrt(1 - .55 ** 2), 0, 0])
        long_bodies = [
            {"photo": photo, "bbox": [0, 0, 100, 200], "score": .9, "quality": 30,
             "embedding": a if photo in (0, 8) else soft}
            for photo in range(9)
        ]
        long_items = [{"name": f"{index}.jpg"} for index in range(9)]
        beyond_gap = fg.build_face_groups(long_faces, long_bodies, 9, long_items, {**PARAMS, "continuityMaxGap": 3})
        self.assertEqual(beyond_gap["stats"]["continuityAssignments"], 0)
        self.assertEqual(next(group for group in beyond_gap["groups"] if "0.jpg" in group["photos"])["photos"], ["0.jpg", "8.jpg"])

    def test_probe_reports_optional_runtime_state_without_loading_models(self):
        probe = fg.probe_face_grouping({"modelDir": str(ROOT / "missing-models")})
        self.assertIn("available", probe)
        self.assertFalse(probe["available"])
        self.assertIn("dependencies", probe)
        self.assertIn("missingModels", probe)
        self.assertTrue(probe["missingModels"])
        self.assertIn("person-reidentification-retail-0270.onnx", " ".join(probe["missingModels"]))


if __name__ == "__main__":
    unittest.main(verbosity=2)
