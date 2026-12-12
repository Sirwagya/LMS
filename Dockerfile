# syntax=docker/dockerfile:1

# --- Frontend bundle -------------------------------------------------------
FROM node:22-alpine AS web
WORKDIR /web
COPY package.json package-lock.json ./
RUN npm ci
COPY index.html vite.config.ts tsconfig.json tsconfig.app.json tsconfig.node.json tailwind.config.js postcss.config.js ./
COPY public ./public
COPY src ./src
RUN npm run build

# --- Go backend ------------------------------------------------------------
FROM golang:1.26-alpine AS backend
WORKDIR /src
COPY backend/go.mod backend/go.sum ./
RUN --mount=type=cache,target=/go/pkg/mod go mod download
COPY backend/ ./
RUN --mount=type=cache,target=/go/pkg/mod \
    --mount=type=cache,target=/root/.cache/go-build \
    CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /out/api ./cmd/api \
 && CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /out/worker ./cmd/worker \
 && CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /out/bootstrap-admin ./cmd/bootstrap-admin

# --- Runtime ---------------------------------------------------------------
FROM alpine:3.21
RUN addgroup -S lms && adduser -S -G lms lms \
 && apk add --no-cache ca-certificates wget
COPY --from=backend /out/api /out/worker /out/bootstrap-admin /usr/local/bin/
COPY --from=web /web/dist /var/lib/lms/web
RUN mkdir -p /var/lib/lms/assets && chown -R lms:lms /var/lib/lms
USER lms
WORKDIR /var/lib/lms
ENV HTTP_ADDR=0.0.0.0:3001 \
    ASSET_STORAGE_DIR=/var/lib/lms/assets \
    WEB_DIST_DIR=/var/lib/lms/web
EXPOSE 3001
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD wget -q -O /dev/null http://127.0.0.1:3001/health || exit 1
ENTRYPOINT ["/usr/local/bin/api"]
