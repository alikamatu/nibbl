# Nibbl web app: Next.js standalone server on Node 20 Alpine, running as non-root.
# Build from the repository root (the app lives in a pnpm workspace):
#   docker build -f web/Dockerfile -t nibbl-web \
#     --build-arg NEXT_PUBLIC_API_URL=https://api.example.com \
#     --build-arg NEXT_PUBLIC_SITE_URL=https://example.com .
# NEXT_PUBLIC_* values are baked into the build, so each environment needs its own image.
FROM node:20-alpine AS deps
RUN corepack enable
WORKDIR /repo
ENV HUSKY=0
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY web/package.json web/
COPY packages packages
RUN pnpm install --frozen-lockfile --filter @nibbl/web...

FROM deps AS build
COPY web web
ARG NEXT_PUBLIC_API_URL
ARG NEXT_PUBLIC_SITE_URL
ARG NEXT_PUBLIC_APP_ENV=production
ARG NEXT_PUBLIC_RELEASE=dev
ARG NEXT_PUBLIC_SENTRY_DSN=
ARG NEXT_PUBLIC_MAP_TILE_URL=
ARG NEXT_PUBLIC_MAP_ATTRIBUTION=
ENV NEXT_PUBLIC_API_URL=$NEXT_PUBLIC_API_URL \
    NEXT_PUBLIC_SITE_URL=$NEXT_PUBLIC_SITE_URL \
    NEXT_PUBLIC_APP_ENV=$NEXT_PUBLIC_APP_ENV \
    NEXT_PUBLIC_RELEASE=$NEXT_PUBLIC_RELEASE \
    NEXT_PUBLIC_SENTRY_DSN=$NEXT_PUBLIC_SENTRY_DSN \
    NEXT_PUBLIC_MAP_TILE_URL=$NEXT_PUBLIC_MAP_TILE_URL \
    NEXT_PUBLIC_MAP_ATTRIBUTION=$NEXT_PUBLIC_MAP_ATTRIBUTION \
    NEXT_TELEMETRY_DISABLED=1
RUN test -n "$NEXT_PUBLIC_API_URL" || (echo "Set --build-arg NEXT_PUBLIC_API_URL" && exit 1)
RUN pnpm --filter @nibbl/web build

FROM node:20-alpine AS run
WORKDIR /app
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    HOSTNAME=0.0.0.0
RUN addgroup -S nibbl && adduser -S nibbl -G nibbl
COPY --from=build --chown=nibbl:nibbl /repo/web/.next/standalone ./
COPY --from=build --chown=nibbl:nibbl /repo/web/.next/static ./web/.next/static
COPY --from=build --chown=nibbl:nibbl /repo/web/public ./web/public
USER nibbl
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/ >/dev/null || exit 1
CMD ["node", "web/server.js"]
