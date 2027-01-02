# Production image: one service runs the API and serves the built web app
# (/) and the staff preview (/tabyan-staff-preview/) on the same origin.
FROM node:24.20.0-bookworm-slim

# ffmpeg converts uploaded videos that do not play everywhere (iPhone HEVC, WebM,
# heavy 1080p) to H.264/AAC 720p; see apps/api/src/media/videoNormalization.ts.
RUN apt-get update \
 && apt-get install -y --no-install-recommends ffmpeg libgomp1 \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app
ENV CI=true \
    ONNXRUNTIME_NODE_INSTALL=skip

# One COPY: Railway's builder failed to mount the stack of per-package COPY
# layers ("overlay ... invalid argument") before npm ci.
COPY . .
RUN npm ci --no-audit --no-fund

# The Mushaf page fonts and word data are too large for Railway's upload limit;
# they come from the object storage bucket (see tools/scripts/build-assets.mjs).
# Railway passes these service variables in as build arguments.
ARG RAILWAY_BUCKET_ENDPOINT
ARG RAILWAY_BUCKET_S3_NAME
ARG RAILWAY_BUCKET_ACCESS_KEY_ID
ARG RAILWAY_BUCKET_SECRET_ACCESS_KEY
ARG RAILWAY_BUCKET_URL_STYLE
# Staging only: take missing files from a deployed site instead of the bucket.
ARG BUILD_ASSETS_BASE_URL
RUN node tools/scripts/build-assets.mjs fetch
# The stored search index may be older than the normalizer; queries and index must be spelled alike.
RUN node apps/web/scripts/build-quran-search-index.mjs

# Staging only: "1" builds a site that is the Mushaf and nothing else.
ARG VITE_MUSHAF_ONLY

# Live recitation models (providers "tilawi" and "zipformer", and the second listener), pinned and checksum-verified.
# onnxruntime-node ships binaries for every platform; keep only linux.
RUN node tools/scripts/fetch-asr-model.mjs \
 && node tools/scripts/fetch-zipformer-model.mjs \
 && node tools/scripts/fetch-tilawa-model.mjs \
 && rm -rf node_modules/onnxruntime-node/bin/napi-v6/darwin node_modules/onnxruntime-node/bin/napi-v6/win32

RUN PORT=5173 BASE_PATH=/ npm run build --workspace @workspace/tabyan \
 && PORT=5174 BASE_PATH=/tabyan-staff-preview/ npm run build --workspace @workspace/tabyan-staff-preview \
 && NODE_ENV=production npm run build --workspace @workspace/api-server

ENV NODE_ENV=production \
    TABYAN_WEB_DIST=/app/apps/web/dist/public \
    TABYAN_STAFF_PREVIEW_DIST=/app/apps/staff-preview/dist/public \
    TABYAN_TILAWI_MODEL_DIR=/app/apps/api/models/tilawi \
    TABYAN_ZIPFORMER_MODEL_DIR=/app/apps/api/models/zipformer \
    TABYAN_TILAWA_MODEL_DIR=/app/apps/api/models/tilawa

WORKDIR /app/apps/api
CMD ["node", "--enable-source-maps", "dist/index.mjs"]
