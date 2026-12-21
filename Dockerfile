# syntax=docker/dockerfile:1

FROM golang:1.27-alpine AS builder

WORKDIR /src

RUN apk add --no-cache ca-certificates && mkdir -p /out/data && chown 65532:65532 /out/data

COPY go.mod go.sum ./
RUN go mod download

COPY cmd ./cmd
COPY internal ./internal
COPY web ./web

RUN CGO_ENABLED=0 GOOS=linux go build -trimpath -ldflags="-s -w" -o /out/krakow-transport ./cmd/krakow-transport

FROM scratch

COPY --from=builder /etc/ssl/certs/ca-certificates.crt /etc/ssl/certs/ca-certificates.crt
COPY --from=builder --chown=65532:65532 /out/data /data
COPY --from=builder /out/krakow-transport /krakow-transport

ENV PORT=8080 \
    DB_PATH=/data/krakow.db \
    TMPDIR=/data

USER 65532:65532
EXPOSE 8080

ENTRYPOINT ["/krakow-transport"]
