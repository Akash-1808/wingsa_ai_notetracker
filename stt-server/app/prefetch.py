"""Download every model once so the first real session does not wait (and so Docker images carry the weights).

    python -m app.prefetch

Reads WHISPER_MODEL, MODEL_CACHE_DIR, DIARIZE_BACKEND from the environment (and `.env`). Needs no token secret.
"""
from __future__ import annotations

import logging
import os
import sys
from pathlib import Path

from .config import _load_dotenv

log = logging.getLogger("stt.prefetch")


def main() -> int:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    _load_dotenv(Path(__file__).resolve().parent.parent / ".env")
    model = os.environ.get("WHISPER_MODEL", "large-v3-turbo")
    cache = Path(os.environ.get("MODEL_CACHE_DIR", "./models"))
    diarize = os.environ.get("DIARIZE_BACKEND", "ecapa") == "ecapa"
    cache.mkdir(parents=True, exist_ok=True)

    log.info("whisper model %s -> %s", model, cache)
    from faster_whisper.utils import download_model  # [verify] present in faster-whisper >= 1.0

    download_model(model, cache_dir=str(cache))

    log.info("silero vad")
    from silero_vad import load_silero_vad

    load_silero_vad()  # the weights ship inside the pip package; this proves they load

    if diarize:
        log.info("ecapa speaker model")
        from .diarizer import EcapaEmbedder

        EcapaEmbedder(cache, "cpu")

    log.info("done")
    return 0


if __name__ == "__main__":
    sys.exit(main())
