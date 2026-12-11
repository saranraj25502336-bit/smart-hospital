"""Hugging Face Space: face-api

Exposes two Gradio endpoints used by the MediCare AI backend:
  - /get_embedding   : img -> {"success": True/False, "embedding": [512 floats]}
  - /compare_faces    : img1, img2 -> {"match": bool, "similarity": float}
"""
import os
import tempfile
import logging

import cv2
import numpy as np
import gradio as gr
from PIL import Image

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)

# InsightFace
try:
    from insightface.app import FaceAnalysis
    _app = FaceAnalysis(name=os.environ.get("FACE_MODEL", "buffalo_s"),
                        providers=["CPUExecutionProvider"],
                        allowed_modules=["detection", "recognition"])
    _app.prepare(ctx_id=0, det_size=(640, 640))
    logger.info("InsightFace ready")
except Exception as e:
    _app = None
    logger.error("InsightFace init failed: %s", e)

THRESHOLD = float(os.environ.get("FACE_THRESHOLD", "0.45"))


def _load_image(image_path):
    try:
        img = cv2.imread(image_path)
        if img is None:
            pil = Image.open(image_path).convert("RGB")
            img = cv2.cvtColor(np.array(pil), cv2.COLOR_RGB2BGR)
        return cv2.cvtColor(img, cv2.COLOR_BGR2RGB)
    except Exception as e:
        logger.warning("load image failed: %s", e)
        return None


def _embedding_from_image(rgb):
    if _app is None or rgb is None:
        return None
    try:
        faces = _app.get(rgb)
        if not faces:
            return None
        face = max(faces, key=lambda f: float(getattr(f, "det_score", 0.0)))
        emb = None
        if getattr(face, "normed_embedding", None) is not None:
            emb = face.normed_embedding
        elif getattr(face, "embedding", None) is not None:
            emb = face.embedding
            n = np.linalg.norm(emb)
            if n > 0:
                emb = emb / n
        if emb is None:
            return None
        return [float(x) for x in np.asarray(emb, dtype=np.float32).flatten().tolist()]
    except Exception as e:
        logger.warning("embedding error: %s", e)
        return None


def get_embedding(img):
    path = img if isinstance(img, str) else None
    if path is None and hasattr(img, "name"):
        path = img.name
    rgb = _load_image(path) if path else None
    if rgb is None and img is not None:
        try:
            rgb = np.array(img)
        except Exception:
            rgb = None
    emb = _embedding_from_image(rgb)
    if emb is None:
        return {"success": False, "embedding": None}
    return {"success": True, "embedding": emb}


def compare_faces(img1, img2):
    def _path(x):
        if isinstance(x, str):
            return x
        if hasattr(x, "name"):
            return x.name
        return None

    p1, p2 = _path(img1), _path(img2)
    e1 = _embedding_from_image(_load_image(p1)) if p1 else None
    e2 = _embedding_from_image(_load_image(p2)) if p2 else None
    # fallback if gradio passed PIL
    if e1 is None and not isinstance(img1, str):
        try:
            e1 = _embedding_from_image(np.array(img1))
        except Exception:
            pass
    if e2 is None and not isinstance(img2, str):
        try:
            e2 = _embedding_from_image(np.array(img2))
        except Exception:
            pass
    if e1 is None or e2 is None:
        return {"match": False, "similarity": 0.0}
    a = np.asarray(e1, dtype=np.float32)
    b = np.asarray(e2, dtype=np.float32)
    sim = float(np.dot(a, b))
    return {"match": bool(sim >= THRESHOLD), "similarity": sim}


with gr.Blocks() as demo:
    gr.Markdown("# face-api")
    with gr.Row():
        inp = gr.Image(type="filepath", label="Image")
        out = gr.JSON(label="Embedding")
    btn = gr.Button("Get embedding")
    btn.click(get_embedding, inputs=inp, outputs=out, api_name="get_embedding")

    with gr.Row():
        i1 = gr.Image(type="filepath", label="Image 1")
        i2 = gr.Image(type="filepath", label="Image 2")
        o2 = gr.JSON(label="Compare")
    btn2 = gr.Button("Compare")
    btn2.click(compare_faces, inputs=[i1, i2], outputs=o2, api_name="compare_faces")

demo.launch()
