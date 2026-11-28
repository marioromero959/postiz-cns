# Herramientas de video para Postiz (CNS): VideoCaptioner (GPL-3.0) y AutoClip (MIT) sin modificar,
# usadas por línea de comandos. Uso interno, sin puertos publicados.
FROM python:3.11-slim
ENV PYTHONUNBUFFERED=1 PIP_NO_CACHE_DIR=1 PIP_DISABLE_PIP_VERSION_CHECK=1 QT_QPA_PLATFORM=offscreen
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg curl fonts-dejavu-core fonts-noto-core \
      libgl1 libglib2.0-0 libxkbcommon0 libdbus-1-3 libfontconfig1 \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY requirements.txt ./
RUN pip install -r requirements.txt
# Modelo de Whisper incluido en la imagen (no se descarga al usar)
ARG WHISPER_MODEL=small
RUN python -c "from faster_whisper import WhisperModel; WhisperModel('${WHISPER_MODEL}', device='cpu', compute_type='int8', download_root='/models')"
# Estilos de subtítulos con la marca de CNS (el paquete de pip no trae los de ejemplo)
COPY estilos/ /root/.local/share/VideoCaptioner/resource/subtitle_style/
COPY server.py ./
ENV WHISPER_MODEL=${WHISPER_MODEL} WHISPER_DIR=/models WORK_DIR=/data/jobs PORT=3000
EXPOSE 3000
CMD ["python", "server.py"]
