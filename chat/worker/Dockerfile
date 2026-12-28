# syntax=docker/dockerfile:1

ARG GO_VERSION=1.27.5

FROM golang:${GO_VERSION}-bookworm AS build
WORKDIR /src
COPY . .
RUN --mount=type=cache,target=/root/.cache/go-build \
    CGO_ENABLED=0 go build -trimpath -ldflags "-s -w" -o /out/worker ./cmd/worker

FROM gcr.io/distroless/static-debian12:nonroot
COPY --from=build /out/worker /worker
USER 65532:65532
EXPOSE 8460
HEALTHCHECK --interval=10s --timeout=4s --start-period=5s --retries=3 CMD ["/worker", "healthcheck"]
STOPSIGNAL SIGTERM
ENTRYPOINT ["/worker"]
