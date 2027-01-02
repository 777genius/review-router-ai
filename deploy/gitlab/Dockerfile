FROM --platform=$BUILDPLATFORM golang:1.26.10-bookworm AS managed-ocr

ARG TARGETARCH
WORKDIR /engine
COPY .gitlab-review-engine/tools/ocr/ ./tools/ocr/
RUN set -eu; \
    mkdir -p /out/lib; \
    case "$TARGETARCH" in \
      amd64) \
        GOOS=linux GOARCH=amd64 tools/ocr/build.sh --out /out/ocr; \
        cmp tools/ocr/qualifications/related-target-context-v1.manifest /out/ocr/MANIFEST; \
        (cd /out/ocr && sha256sum -c opencodereview.sha256); \
        install -o root -g root -m 0555 /out/ocr/opencodereview /out/lib/reviewrouter-managed-ocr \
        ;; \
      arm64) ;; \
      *) echo "Unsupported target architecture: $TARGETARCH" >&2; exit 1 ;; \
    esac

FROM node:26.11.1-bookworm-slim AS review-engine

WORKDIR /engine
COPY .gitlab-review-engine/package.json .gitlab-review-engine/package-lock.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund
COPY .gitlab-review-engine/ ./
RUN ./node_modules/.bin/esbuild src/gitlab-managed-entry.ts \
    --bundle --platform=node --target=node26 --format=cjs \
    --outfile=/out/reviewrouter-gitlab-engine.cjs \
    --external:tree-sitter --external:tree-sitter-*
RUN node /out/reviewrouter-gitlab-engine.cjs && npm run build:context-gateway

FROM node:26.11.1-bookworm-slim AS builder

WORKDIR /build

RUN npm install --no-save --no-package-lock --ignore-scripts esbuild@0.28.0 zod@4.4.2

COPY tsconfig.base.json tsconfig.base.json
COPY packages/shared packages/shared
COPY packages/protocol-review-action-v2 packages/protocol-review-action-v2
COPY packages/features/review-publishing packages/features/review-publishing

RUN ./node_modules/.bin/esbuild packages/features/review-publishing/src/interface/cli/reviewrouter-gitlab-review.ts \
    --bundle \
    --platform=node \
    --format=esm \
    --target=node26 \
    --alias:@reviewrouter/shared/scm=/build/packages/shared/src/scm/index.ts \
    --alias:@reviewrouter/shared=/build/packages/shared/src/index.ts \
    --alias:@reviewrouter/protocol-review-action-v2=/build/packages/protocol-review-action-v2/src/index.ts \
    --outfile=/build/reviewrouter-gitlab-review.mjs

FROM node:26.11.1-bookworm-slim

ARG IMAGE_SOURCE="https://github.com/777genius/review-router-ai"
ARG IMAGE_REVISION="unknown"
ARG IMAGE_VERSION="v1"
ARG REVIEW_ENGINE_REVISION="unknown"

LABEL org.opencontainers.image.title="ReviewRouter GitLab Runtime"
LABEL org.opencontainers.image.description="ReviewRouter CI runtime for GitLab merge request reviews"
LABEL org.opencontainers.image.source="${IMAGE_SOURCE}"
LABEL org.opencontainers.image.revision="${IMAGE_REVISION}"
LABEL org.opencontainers.image.version="${IMAGE_VERSION}"
LABEL io.reviewrouter.gitlab.engine.revision="${REVIEW_ENGINE_REVISION}"

WORKDIR /app

RUN apt-get update \
  && apt-get install -y --no-install-recommends bubblewrap ca-certificates git util-linux \
  && rm -rf /var/lib/apt/lists/*

# Managed reviews verify this binary against the captured agent profile before use.
RUN npm install -g @openai/codex@0.147.0
RUN set -eu; \
  binary="$(find /usr/local/lib/node_modules/@openai/codex/node_modules -path '*/bin/codex' -type f)"; \
  test -n "$binary"; \
  cp "$binary" /usr/local/lib/reviewrouter-managed-codex; \
  chmod 0555 /usr/local/lib/reviewrouter-managed-codex

# The global `codex` stays at the version existing manual-token jobs already use;
# it must be installed last so it is the one on PATH.
RUN npm install -g @openai/codex@0.135.0
RUN set -eu; \
  binary="$(find /usr/local/lib/node_modules/@openai/codex/node_modules -path '*/bin/codex' -type f)"; \
  test -n "$binary"; \
  cp "$binary" /usr/local/lib/reviewrouter-codex; \
  chmod 0555 /usr/local/lib/reviewrouter-codex

COPY --from=builder /build/reviewrouter-gitlab-review.mjs /usr/local/lib/reviewrouter-gitlab-review.mjs
COPY --from=managed-ocr /out/lib/ /usr/local/lib/
COPY --from=review-engine /out/reviewrouter-gitlab-engine.cjs /usr/local/lib/reviewrouter-gitlab-engine.cjs
COPY --from=review-engine /engine/dist/context-gateway.js /usr/local/lib/context-gateway.js
COPY --from=review-engine /engine/dist/context-gateway.release.json /usr/local/lib/context-gateway.release.json
COPY deploy/gitlab/reviewrouter-gitlab-fetch-merge-request.sh /usr/local/bin/reviewrouter-gitlab-fetch-merge-request

RUN printf '%s\n' '#!/bin/sh' 'exec node /usr/local/lib/reviewrouter-gitlab-review.mjs "$@"' > /usr/local/bin/reviewrouter-gitlab-review \
  && chmod +x /usr/local/bin/reviewrouter-gitlab-review
RUN chmod +x /usr/local/bin/reviewrouter-gitlab-fetch-merge-request

ENV NODE_ENV=production
ENV PATH="/usr/local/bin:${PATH}"

CMD ["reviewrouter-gitlab-review", "--help"]
