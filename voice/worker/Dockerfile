# syntax=docker/dockerfile:1
# Bloom voice worker: Go + Pion, libopus (cgo) and Silero VAD on ONNX Runtime.
# Build from voice/worker:
#   docker build \
#     --build-arg ONNXRUNTIME_SHA256=<sha256 of the onnxruntime tgz> \
#     --build-arg SILERO_SHA256=<sha256 of silero_vad.onnx> \
#     -t bloom-voice-worker .
# Both checksums are required: the build fails rather than trust an unpinned download.
# ONNXRUNTIME_VERSION must match what github.com/yalue/onnxruntime_go in go.mod expects.

ARG GO_VERSION=1.27.5
ARG DEBIAN=bookworm

FROM golang:${GO_VERSION}-${DEBIAN} AS build
ARG ONNXRUNTIME_VERSION=1.31.0
# x64 or aarch64 (ARM hosts such as OCI Ampere).
ARG ORT_ARCH=x64
ARG ONNXRUNTIME_SHA256
ARG SILERO_VERSION=v5.1.2
ARG SILERO_SHA256
RUN apt-get update && apt-get install -y --no-install-recommends libopus-dev libopusfile-dev pkg-config ca-certificates curl \
 && rm -rf /var/lib/apt/lists/*
RUN test -n "$ONNXRUNTIME_SHA256" && test -n "$SILERO_SHA256" \
 && curl -fsSL -o /tmp/ort.tgz "https://github.com/microsoft/onnxruntime/releases/download/v${ONNXRUNTIME_VERSION}/onnxruntime-linux-${ORT_ARCH}-${ONNXRUNTIME_VERSION}.tgz" \
 && echo "${ONNXRUNTIME_SHA256}  /tmp/ort.tgz" | sha256sum -c - \
 && mkdir -p /opt/ort && tar -xzf /tmp/ort.tgz -C /opt/ort --strip-components=1 \
 && curl -fsSL -o /opt/silero_vad.onnx "https://github.com/snakers4/silero-vad/raw/${SILERO_VERSION}/src/silero_vad/data/silero_vad.onnx" \
 && echo "${SILERO_SHA256}  /opt/silero_vad.onnx" | sha256sum -c -
# Hush noise suppression (Apache-2.0): stateful ONNX export of weya-ai/hush, pinned by commit and hash.
ARG HUSH_COMMIT=16f7c2a41eff6bf71dc9d6e18f30a034f7389e3f
RUN mkdir -p /opt/hush && cd /opt/hush \
 && for m in enc erb_dec df_dec; do curl -fsSL -o $m.onnx "https://raw.githubusercontent.com/arpesenti/livekit-plugins-hush/${HUSH_COMMIT}/src/livekit/plugins/hush/models/$m.onnx"; done \
 && printf '%s\n' \
    "eed80a17a2e4f33209e648cf35fdd3719499319771bdf2aa3fe4b56a48cfeaba  enc.onnx" \
    "dfda32e6d3ad8bf68e075c12b5319c3a9ed264e3eb1c9da20261eeda04ea1a9a  erb_dec.onnx" \
    "dae10024478a0cef057eeb91021a927c631af6387789fc88ce0f57621c7b269b  df_dec.onnx" | sha256sum -c -
WORKDIR /src
COPY go.mod go.sum ./
RUN --mount=type=cache,target=/go/pkg/mod go mod download
COPY . .
ARG BUILD=dev
# Cache mounts keep the Go module and build caches between builds: only changed packages recompile.
RUN --mount=type=cache,target=/go/pkg/mod --mount=type=cache,target=/root/.cache/go-build \
    CGO_ENABLED=1 go build -trimpath -tags "opus onnx" -ldflags "-s -w" -o /out/worker ./cmd/worker

FROM debian:${DEBIAN}-slim
RUN apt-get update && apt-get install -y --no-install-recommends libopus0 libopusfile0 ca-certificates \
 && rm -rf /var/lib/apt/lists/* \
 && useradd --system --uid 10001 --no-create-home bloom
COPY --from=build /opt/ort/lib/libonnxruntime.so* /usr/lib/
COPY --from=build /opt/silero_vad.onnx /opt/bloom/silero_vad.onnx
COPY --from=build /opt/hush /opt/bloom/hush
COPY --from=build /out/worker /usr/local/bin/worker
ARG BUILD=dev
ENV VOICE_ENV=production \
    VOICE_BUILD=${BUILD} \
    SILERO_MODEL_PATH=/opt/bloom/silero_vad.onnx \
    HUSH_MODEL_DIR=/opt/bloom/hush \
    ONNXRUNTIME_LIB=/usr/lib/libonnxruntime.so
USER 10001
# The image has no shell tools: the binary probes its own private /healthz.
HEALTHCHECK --interval=10s --timeout=4s --start-period=10s --retries=3 CMD ["/usr/local/bin/worker", "healthcheck"]
STOPSIGNAL SIGTERM
ENTRYPOINT ["/usr/local/bin/worker"]
