# Nibbl API: a static Go binary on a distroless image, running as non-root.
# Build from the backend folder:  docker build -t nibbl-api backend
FROM golang:1.26-alpine AS build
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY . .
ARG RELEASE=dev
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /out/api ./cmd/api \
 && CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /out/seed ./cmd/seed

# distroless/static has CA certificates and time zone data, and no shell.
FROM gcr.io/distroless/static-debian12:nonroot
WORKDIR /app
COPY --from=build /out/api /app/api
COPY --from=build /out/seed /app/seed
COPY assets /app/assets
ARG RELEASE=dev
ENV APP_ENV=production \
    API_ADDR=:8080 \
    FONT_DIR=/app/assets/fonts \
    BRAND_DIR=/app/assets/brand \
    STORAGE_PATH=/app/data \
    RELEASE=${RELEASE}
EXPOSE 8080
USER nonroot:nonroot
# "api healthcheck" asks /ready, so it fails when the database is unreachable.
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 CMD ["/app/api", "healthcheck"]
ENTRYPOINT ["/app/api"]
