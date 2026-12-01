FROM node:20-bookworm-slim

RUN apt-get update && apt-get install -y --no-install-recommends \
    python3 python3-pip python3-venv curl \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Python ML Service dependencies & files
COPY model_service/requirements.txt ./model_service/requirements.txt
RUN python3 -m venv /opt/venv \
    && /opt/venv/bin/pip install --no-cache-dir -r ./model_service/requirements.txt

COPY model_service/ ./model_service/

# Node.js Express Backend dependencies & files
COPY server/package*.json ./server/
RUN cd /app/server && npm ci --omit=dev

COPY server/ ./server/
COPY docker/start.sh ./docker/start.sh
RUN chmod +x ./docker/start.sh

ENV PORT=7860
ENV HOST=127.0.0.1
ENV NODE_ENV=production
ENV PYTHON_SERVICE_URL=http://127.0.0.1:8000

EXPOSE 7860

CMD ["/app/docker/start.sh"]
