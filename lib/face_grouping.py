#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
本地人物分组：ArcFace 人脸识别 + 人体 ReID（OSNet，Intel Open Model Zoo）。

只输出聚类后的照片归属，不把敏感的人脸/人体特征向量写入输出 JSON。
依赖与模型均为可选项；未安装时基础选片功能不受影响。
"""

from __future__ import annotations

import importlib.util
import math
import os
from pathlib import Path


MODEL_SUBDIR = ("photo-view-and-selector", "models")
REID_FILE = "person-reidentification-retail-0270.onnx"
REID_INPUT_NAME = "data"
PERSON_MODEL_XML = "person-detection-retail-0013.xml"
PERSON_MODEL_BIN = "person-detection-retail-0013.bin"
ARCFACE_FILES = ("det_10g.onnx", "w600k_r50.onnx")
REQUIRED_MODULES = {
    "numpy": "numpy",
    "cv2": "opencv-python",
    "insightface": "insightface",
    "onnxruntime": "onnxruntime",
    "openvino": "openvino",
}


def model_root(value=None):
    raw = value or os.environ.get("PHOTO_VIEW_AND_SELECTOR_MODEL_DIR")
    if raw:
        return Path(str(raw)).expanduser()
    return Path.home() / ".dsh" / MODEL_SUBDIR[0] / MODEL_SUBDIR[1]


def _model_paths(root):
    insightface_root = root / "insightface"
    face_dir = insightface_root / "models" / "buffalo_l"
    return {
        "root": str(root),
        "insightfaceRoot": str(insightface_root),
        "faceDir": str(face_dir),
        "face": [str(face_dir / name) for name in ARCFACE_FILES],
        "reid": str(root / "openvino" / REID_FILE),
        "personXml": str(root / "openvino" / PERSON_MODEL_XML),
        "personBin": str(root / "openvino" / PERSON_MODEL_BIN),
    }


def probe_face_grouping(args=None):
    """只检查依赖与模型文件，不加载大模型也不联网下载。"""

    args = args or {}
    root = model_root(args.get("modelDir") or args.get("root"))
    dependencies = {}
    missing_dependencies = []
    for module, package in REQUIRED_MODULES.items():
        found = importlib.util.find_spec(module) is not None
        dependencies[package] = found
        if not found:
            missing_dependencies.append(package)
    paths = _model_paths(root)
    required_files = paths["face"] + [paths["reid"], paths["personXml"], paths["personBin"]]
    missing_models = [str(Path(name).relative_to(root)) for name in required_files if not Path(name).is_file()]
    missing = missing_dependencies + missing_models
    return {
        "available": len(missing) == 0,
        "modelDir": str(root),
        "dependencies": dependencies,
        "missingDependencies": missing_dependencies,
        "missingModels": missing_models,
        "models": {
            "faceDetection": "SCRFD det_10g (InsightFace buffalo_l)",
            "faceEmbedding": "ArcFace w600k_r50 (InsightFace buffalo_l, 512-d)",
            "personDetection": "OpenVINO person-detection-retail-0013",
            "personReid": "OpenVINO person-reidentification-retail-0286 (OSNet, 256-d)",
        },
        "notes": "All inference runs locally. The first run for other users needs the optional Python packages and model files; no photo is uploaded.",
    }


def _unit(vector):
    import numpy as np

    value = np.asarray(vector, dtype=np.float32).reshape(-1)
    norm = float(np.linalg.norm(value))
    if not np.isfinite(norm) or norm <= 1e-12:
        raise ValueError("image embedding is empty or non-finite")
    return value / norm


def _centroid(vectors):
    import numpy as np

    if not vectors:
        return None
    total = np.zeros_like(vectors[0], dtype=np.float32)
    for vector in vectors:
        total += vector
    norm = float(np.linalg.norm(total))
    return None if norm <= 1e-12 else total / norm


def _iou(left, right):
    lx1, ly1, lx2, ly2 = left
    rx1, ry1, rx2, ry2 = right
    ix1, iy1 = max(lx1, rx1), max(ly1, ry1)
    ix2, iy2 = min(lx2, rx2), min(ly2, ry2)
    inter = max(0.0, ix2 - ix1) * max(0.0, iy2 - iy1)
    if inter <= 0:
        return 0.0
    left_area = max(0.0, lx2 - lx1) * max(0.0, ly2 - ly1)
    right_area = max(0.0, rx2 - rx1) * max(0.0, ry2 - ry1)
    union = left_area + right_area - inter
    return inter / union if union > 0 else 0.0


def _nms(boxes, scores, threshold=0.45):
    order = sorted(range(len(boxes)), key=lambda index: (-float(scores[index]), index))
    kept = []
    for index in order:
        if all(_iou(boxes[index], boxes[previous]) <= threshold for previous in kept):
            kept.append(index)
    return kept


def _greedy_embedding_clusters(observations, threshold, photo_key="photo", embedding_key="embedding", quality_key="quality"):
    """按质量从高到低增量聚类；同一张照片内的多个观测绝不相连，中心向量抑制链式误合并。"""

    order = sorted(
        range(len(observations)),
        key=lambda index: (-float(observations[index].get(quality_key) or 0), observations[index][photo_key], index),
    )
    clusters = []
    for index in order:
        observation = observations[index]
        embedding = _unit(observation[embedding_key])
        best_index, best_score = None, -2.0
        for candidate_index, cluster in enumerate(clusters):
            if observation[photo_key] in cluster["photo_set"]:
                continue
            score = float(_unit(cluster["sum"]) @ embedding)
            if score > best_score:
                best_index, best_score = candidate_index, score
        if best_index is not None and best_score >= threshold:
            cluster = clusters[best_index]
            cluster["members"].append(index)
            cluster["photo_set"].add(observation[photo_key])
            cluster["sum"] = cluster["sum"] + embedding
        else:
            cluster = {"members": [index], "photo_set": {observation[photo_key]}, "sum": embedding.copy()}
            clusters.append(cluster)
        observation["cluster"] = best_index if best_index is not None and best_score >= threshold else len(clusters) - 1
    # best_index is the zero-based index in `clusters`; the expression above is valid because a new
    # cluster was appended at the end when no existing cluster was chosen.
    for cluster in clusters:
        cluster["centroid"] = _unit(cluster["sum"])
    return clusters


def _new_identity():
    return {"faces": [], "bodies": [], "photos": {}}


def _mark_photo(identity, photo_index, method, score=0.0):
    record = identity["photos"].setdefault(photo_index, {"methods": set(), "score": 0.0})
    record["methods"].add(method)
    record["score"] = max(float(record["score"]), float(score or 0.0))


def build_face_groups(face_observations, body_observations, photo_count, items, params):
    """
    将检测结果聚类为人物。
    face/body observations 为带 numpy 向量的字典；返回结果不包含向量本身。
    """

    import numpy as np

    face_observations = [dict(item) for item in face_observations]
    body_observations = [dict(item) for item in body_observations]
    for observation in face_observations + body_observations:
        observation["cluster"] = None
        observation["assigned_via"] = None
        observation.setdefault("ambiguous", False)

    face_threshold = float(params["faceThreshold"])
    body_threshold = float(params["bodyReidThreshold"])
    continuity_enabled = params["continuityEnabled"] is True
    continuity_max_gap = int(params["continuityMaxGap"])
    continuity_threshold = float(params["continuityThreshold"])

    face_clusters = _greedy_embedding_clusters(face_observations, face_threshold) if face_observations else []
    identities = [_new_identity() for _ in face_clusters]
    for observation_index, observation in enumerate(face_observations):
        cluster_index = int(observation["cluster"])
        observation["assigned_via"] = "face"
        identities[cluster_index]["faces"].append(observation)
        _mark_photo(identities[cluster_index], observation["photo"], "face", observation.get("score", 0.0))

    faces_by_photo = {}
    for observation in face_observations:
        faces_by_photo.setdefault(observation["photo"], []).append(observation)
    bodies_by_photo = {}
    for observation in body_observations:
        bodies_by_photo.setdefault(observation["photo"], []).append(observation)

    # 1) 同一身体框内恰好只有一个已知人脸时，将人体外观直接关联到该身份。
    for body in body_observations:
        x1, y1, x2, y2 = body["bbox"]
        candidate_clusters = set()
        for face in faces_by_photo.get(body["photo"], []):
            fx1, fy1, fx2, fy2 = face["bbox"]
            center_x, center_y = (fx1 + fx2) * 0.5, (fy1 + fy2) * 0.5
            if x1 <= center_x <= x2 and y1 <= center_y <= y2:
                candidate_clusters.add(int(face["cluster"]))
        if len(candidate_clusters) == 1:
            cluster_index = next(iter(candidate_clusters))
            body["cluster"] = cluster_index
            body["assigned_via"] = "face-body"
            identities[cluster_index]["bodies"].append(body)
            _mark_photo(identities[cluster_index], body["photo"], "body", body.get("score", 0.0))
        elif len(candidate_clusters) > 1:
            body["ambiguous"] = True

    def body_centroid(cluster_index):
        return _centroid([_unit(body["embedding"]) for body in identities[cluster_index]["bodies"]])

    # 2) 人体外观匹配：把未与脸直接关联的人体归到已有身份，要求达到阈值且与第二候选有明显差距。
    pending_body_ids = {
        body_id for body_id, body in enumerate(body_observations)
        if body["cluster"] is None and not body["ambiguous"] and not faces_by_photo.get(body["photo"])
    }
    while pending_body_ids:
        candidates = []
        for body_id in sorted(pending_body_ids):
            body = body_observations[body_id]
            embedding = _unit(body["embedding"])
            scores = []
            for cluster_index in range(len(identities)):
                if not identities[cluster_index]["faces"]:
                    continue
                photo = body["photo"]
                if any(face["photo"] == photo for face in identities[cluster_index]["faces"]):
                    continue
                if any(existing["photo"] == photo for existing in identities[cluster_index]["bodies"]):
                    continue
                centroid = body_centroid(cluster_index)
                if centroid is not None:
                    scores.append((float(centroid @ embedding), cluster_index))
            if not scores:
                continue
            scores.sort(reverse=True)
            best_score, best_cluster = scores[0]
            second_score = scores[1][0] if len(scores) > 1 else -2.0
            if best_score >= body_threshold and best_score - second_score >= 0.03:
                candidates.append((best_score, body_id, best_cluster))
        if not candidates:
            break
        candidates.sort(reverse=True)
        _, body_id, cluster_index = candidates[0]
        body = body_observations[body_id]
        body["cluster"] = cluster_index
        body["assigned_via"] = "body"
        identities[cluster_index]["bodies"].append(body)
        _mark_photo(identities[cluster_index], body["photo"], "body", body.get("score", 0.0))
        pending_body_ids.remove(body_id)

    # 3) 连续拍摄补全：同一身份在前后两个 ArcFace 人脸锚点之间，中间无冲突且有可用人体时，
    #    按较低的外观阈值（或只有唯一人体时）作为“连续拍摄推断”加入，单独标记来源。
    continuity_log = []
    if continuity_enabled and continuity_threshold >= 0:
        for cluster_index, identity in enumerate(identities):
            if not identity["faces"]:
                continue
            anchors = sorted({face["photo"] for face in identity["faces"]})
            for left, right in zip(anchors, anchors[1:]):
                gap = right - left - 1
                if gap < 1 or gap > continuity_max_gap:
                    continue
                for photo_index in range(left + 1, right):
                    faces_here = faces_by_photo.get(photo_index, [])
                    if any(int(face["cluster"]) != cluster_index for face in faces_here):
                        continue
                    bodies_here = bodies_by_photo.get(photo_index, [])
                    if any(body["cluster"] is not None and int(body["cluster"]) != cluster_index for body in bodies_here):
                        continue
                    candidates = [
                        body for body in bodies_here
                        if body["cluster"] is None and not body["ambiguous"]
                    ]
                    if not candidates:
                        continue
                    centroid = body_centroid(cluster_index)
                    chosen = None
                    chosen_score = None
                    if centroid is not None:
                        ranked = sorted(
                            ((float(centroid @ _unit(body["embedding"])), body) for body in candidates),
                            key=lambda pair: -pair[0],
                        )
                        if ranked[0][0] >= continuity_threshold:
                            margin = ranked[0][0] - ranked[1][0] if len(ranked) > 1 else 1.0
                            if margin >= 0.02:
                                chosen_score, chosen = ranked[0]
                    elif len(candidates) == 1:
                        chosen = candidates[0]
                        chosen_score = 0.0
                    if chosen is None:
                        continue
                    chosen["cluster"] = cluster_index
                    chosen["assigned_via"] = "continuity"
                    identities[cluster_index]["bodies"].append(chosen)
                    _mark_photo(identities[cluster_index], photo_index, "continuity", chosen_score or 0.0)
                    continuity_log.append({
                        "photo": items[photo_index]["name"], "cluster": cluster_index,
                        "leftAnchor": items[left]["name"], "rightAnchor": items[right]["name"],
                        "bodySimilarity": None if chosen_score is None else round(float(chosen_score), 4),
                    })

    # 4) 仍完全没有任何人脸锚点的背影/无脸照片：按人体外观单独形成临时人物组。
    remaining_bodies = [
        body for body in body_observations
        if body["cluster"] is None and not body["ambiguous"] and not faces_by_photo.get(body["photo"])
    ]
    if remaining_bodies:
        body_clusters = _greedy_embedding_clusters(remaining_bodies, body_threshold)
        for cluster in body_clusters:
            identity = _new_identity()
            cluster_index = len(identities)
            identities.append(identity)
            for local_index in cluster["members"]:
                body = remaining_bodies[local_index]
                body["cluster"] = cluster_index
                body["assigned_via"] = "body-only"
                identity["bodies"].append(body)
                _mark_photo(identity, body["photo"], "body", body.get("score", 0.0))

    populated = [(index, identity) for index, identity in enumerate(identities) if identity["photos"]]
    populated.sort(key=lambda pair: (
        min(pair[1]["photos"]),
        0 if pair[1]["faces"] else 1,
        pair[0],
    ))
    groups = []
    for order_index, (_, identity) in enumerate(populated, start=1):
        photo_indices = sorted(identity["photos"])
        photos = []
        evidence = {}
        for photo_index in photo_indices:
            name = items[photo_index]["name"]
            photos.append(name)
            record = identity["photos"][photo_index]
            ordered_methods = [method for method in ("face", "body", "continuity") if method in record["methods"]]
            evidence[name] = {"methods": ordered_methods, "score": round(float(record["score"]), 4)}
        if identity["faces"]:
            cover_face = max(identity["faces"], key=lambda face: (float(face.get("quality") or 0), -face["photo"]))
            cover = {"name": items[cover_face["photo"]]["name"], "kind": "face"}
        else:
            cover_body = max(identity["bodies"], key=lambda body: (float(body.get("quality") or 0), -body["photo"]))
            cover = {"name": items[cover_body["photo"]]["name"], "kind": "body"}
        groups.append({
            "id": "person-%02d" % order_index,
            "name": "人物 %02d" % order_index,
            "provisional": len(identity["faces"]) == 0,
            "photos": photos,
            "evidence": evidence,
            "cover": cover,
            "faceObservations": len(identity["faces"]),
            "bodyObservations": len(identity["bodies"]),
        })

    grouped_photos = {name for group in groups for name in group["photos"]}
    return {
        "groups": groups,
        "stats": {
            "peopleCount": len(groups),
            "provisionalCount": sum(1 for group in groups if group["provisional"]),
            "faceObservations": len(face_observations),
            "bodyObservations": len(body_observations),
            "photosWithPeople": len(grouped_photos),
            "photosWithoutPeople": max(0, int(photo_count) - len(grouped_photos)),
            "continuityAssignments": len(continuity_log),
        },
        "continuity": continuity_log,
    }


def _detect_people(cv2, image, compiled, min_score):
    import numpy as np

    height, width = image.shape[:2]
    resized = cv2.resize(image, (544, 320), interpolation=cv2.INTER_LINEAR)
    blob = resized.transpose(2, 0, 1)[None].astype(np.float32)
    raw = np.asarray(compiled([blob])[compiled.outputs[0]]).reshape(-1, 7)
    boxes, scores = [], []
    for row in raw:
        score = float(row[2])
        if not np.isfinite(score) or score < min_score:
            continue
        nx1, ny1, nx2, ny2 = [float(value) for value in row[3:7]]
        x1, x2 = max(0.0, min(1.0, nx1)) * width, max(0.0, min(1.0, nx2)) * width
        y1, y2 = max(0.0, min(1.0, ny1)) * height, max(0.0, min(1.0, ny2)) * height
        if x2 - x1 < 12 or y2 - y1 < 24:
            continue
        boxes.append([float(x1), float(y1), float(x2), float(y2)])
        scores.append(score)
    kept = _nms(boxes, scores)
    return [(boxes[index], scores[index]) for index in kept]


def run_face_grouping(args, progress_callback):
    """对 items 逐张运行本地人脸与人体 ReID，然后执行受约束的聚类。"""

    started = __import__("time").time()
    root = model_root((args or {}).get("modelDir") or (args or {}).get("root"))
    probe = probe_face_grouping({"modelDir": str(root)})
    if not probe["available"]:
        missing = probe["missingDependencies"] + probe["missingModels"]
        raise RuntimeError(
            "人物分组所需的本地模型或依赖缺失：" + "、".join(missing) +
            "。请安装可选依赖（insightface、onnxruntime、openvino、opencv-python-headless、numpy）并将模型放入 " + str(root)
        )

    # 人物分组应保持离线；关闭 OpenVINO 的可选遥测。
    os.environ["OPENVINO_TELEMETRY_OPT_IN"] = "0"
    import cv2
    import numpy as np
    import onnxruntime as ort
    import openvino as ov
    from insightface.app import FaceAnalysis
    from view_and_selector import flatten_rgb, load_source

    ort.set_default_logger_severity(3)

    params = args["params"]
    items = [item for item in args.get("items", []) if isinstance(item, dict)]
    total = len(items)
    progress_callback(0, total, "正在加载本地 ArcFace 与人体 ReID 模型…")
    app = FaceAnalysis(
        name="buffalo_l", root=str(root / "insightface"),
        allowed_modules=["detection", "recognition"], providers=["CPUExecutionProvider"],
    )
    app.prepare(ctx_id=-1, det_size=(640, 640))
    body_enabled = params.get("bodyEnabled", True) is True
    det_compiled = None
    reid_session = None
    if body_enabled:
        core = ov.Core()
        det_compiled = core.compile_model(core.read_model(str(root / "openvino" / PERSON_MODEL_XML)), "CPU")
        options = ort.SessionOptions()
        options.log_severity_level = 3
        reid_session = ort.InferenceSession(
            str(root / "openvino" / REID_FILE), sess_options=options, providers=["CPUExecutionProvider"],
        )
        reid_input = reid_session.get_inputs()[0].name
        reid_output = reid_session.get_outputs()[0].name

    face_observations = []
    body_observations = []
    failed = []
    for photo_index, item in enumerate(items):
        name = str(item.get("name") or Path(str(item.get("path", ""))).name)
        progress_callback(photo_index, total, "正在分析人物 %d/%d：%s" % (photo_index + 1, total, name))
        try:
            pil_image = load_source(str(item.get("path", "")), full=False)
            rgb = np.asarray(flatten_rgb(pil_image), dtype=np.uint8)
            image = cv2.cvtColor(rgb, cv2.COLOR_RGB2BGR)
            for facedata in app.get(image):
                bbox = [float(value) for value in facedata.bbox]
                width, height = bbox[2] - bbox[0], bbox[3] - bbox[1]
                score = float(facedata.det_score)
                if score < float(params["faceDetScore"]) or min(width, height) < int(params["minFaceSize"]):
                    continue
                vector = getattr(facedata, "normed_embedding", None)
                if vector is None:
                    vector = facedata.embedding
                embedding = _unit(vector)
                face_observations.append({
                    "photo": photo_index, "bbox": [round(v, 2) for v in bbox], "score": score,
                    "embedding": embedding, "quality": score * math.sqrt(max(1.0, width * height)),
                })
            if body_enabled and det_compiled is not None:
                people = _detect_people(cv2, image, det_compiled, float(params["bodyDetScore"]))
                for bbox, score in people:
                    x1, y1, x2, y2 = [int(round(v)) for v in bbox]
                    x1, y1 = max(0, x1), max(0, y1)
                    x2, y2 = min(image.shape[1], x2), min(image.shape[0], y2)
                    crop = image[y1:y2, x1:x2]
                    if crop.size == 0 or crop.shape[1] < 12 or crop.shape[0] < 24:
                        continue
                    resized = cv2.resize(crop, (128, 256), interpolation=cv2.INTER_LINEAR)
                    value = resized.astype(np.float32).transpose(2, 0, 1)[None]
                    output = reid_session.run([reid_output], {reid_input: value})[0][0]
                    embedding = _unit(output)
                    body_observations.append({
                        "photo": photo_index, "bbox": [float(x1), float(y1), float(x2), float(y2)],
                        "score": score, "embedding": embedding,
                        "quality": score * math.sqrt(max(1.0, (x2 - x1) * (y2 - y1))),
                    })
        except Exception as error:  # 单张失败不影响其他照片
            failed.append({"name": name, "error": str(error) or error.__class__.__name__})
        progress_callback(photo_index + 1, total, "已完成 %d/%d：%s" % (photo_index + 1, total, name))

    progress_callback(total, total, "正在聚类人物并进行连续拍摄补全…")
    result = build_face_groups(face_observations, body_observations, total, items, params)
    result.update({
        "kind": "face-grouping",
        "total": total,
        "failed": failed,
        "params": dict(params),
        "modelInfo": {
            "face": "ArcFace buffalo_l (SCRFD det_10g + w600k_r50)",
            "body": "OpenVINO person-detection-retail-0013 + person-reidentification-retail-0286 (OSNet)",
            "bodyEnabled": body_enabled,
        },
        "elapsedSeconds": round(__import__("time").time() - started, 3),
    })
    return result
