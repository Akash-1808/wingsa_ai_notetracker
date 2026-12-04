# CPU image: fine for development and as a stage-laptop backup (use WHISPER_MODEL=small.en or base.en).
# Build:  docker build -t venxa-stt .
# Run:    docker run --rm -p 8765:8765 --env-file .env venxa-stt
FROM python:3.13-slim

ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 \
    MODEL_CACHE_DIR=/models WHISPER_DEVICE=cpu WHISPER_COMPUTE_TYPE=int8 WHISPER_MODEL=small.en

RUN apt-get update && apt-get install -y --no-install-recommends libsndfile1 ffmpeg && rm -rf /var/lib/apt/lists/*

WORKDIR /srv
COPY requirements.txt requirements-ml.txt ./
RUN pip install --no-cache-dir -r requirements-ml.txt

COPY app ./app
# Weights are fetched at build time so the container starts offline and fast.
RUN python -m app.prefetch

EXPOSE 8765
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8765"]
