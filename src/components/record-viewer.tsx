"use dom";

import type { DOMProps } from "expo/dom";
import type { PDFDocumentProxy, RenderTask } from "pdfjs-dist";
import { toByteArray } from "base64-js";
import React, { useEffect, useEffectEvent, useRef, useState } from "react";

type Props = {
  load: () => Promise<string>;
  height: number;
  dom?: DOMProps;
};

type Point = { x: number; y: number };
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const midpoint = (a: Point, b: Point) => ({
  x: (a.x + b.x) / 2,
  y: (a.y + b.y) / 2,
});

function useDocumentZoom(enabled: boolean) {
  const viewport = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(1);
  const scale = useRef(1);

  // Keep the same document point under the fingers, including when the
  // centered page first becomes tall enough to scroll.
  const zoomTo = React.useCallback(
    (value: number, from?: Point, to = from) => {
      const area = viewport.current;
      const sheet = area?.querySelector<HTMLElement>("img,canvas");
      if (!area || !sheet) {
        scale.current = 1;
        setZoom(1);
        return;
      }
      const bounds = area.getBoundingClientRect();
      const before = sheet.getBoundingClientRect();
      if (!before.width || !before.height) return;
      const next = Math.max(1, Math.min(4, value));
      const x = from?.x ?? bounds.left + bounds.width / 2;
      const y = from?.y ?? bounds.top + bounds.height / 2;
      const u = Math.min(1, Math.max(0, (x - before.left) / before.width));
      const v = Math.min(1, Math.max(0, (y - before.top) / before.height));
      sheet.style.width = next * 100 + "%";
      const after = sheet.getBoundingClientRect();
      area.scrollLeft += after.left + u * after.width - (to?.x ?? x);
      area.scrollTop += after.top + v * after.height - (to?.y ?? y);
      scale.current = next;
      setZoom(next);
    },
    [],
  );

  useEffect(() => {
    const area = viewport.current;
    if (!area || !enabled) return;
    const points = new Map<number, Point>();
    let tap: Point | undefined;
    let started = 0;
    let last: { point: Point; time: number } | undefined;
    let frame = 0;
    let pinch: { center: Point; span: number; zoom: number } | undefined;
    function flush() {
      cancelAnimationFrame(frame);
      frame = 0;
      if (points.size !== 2 || !pinch) return;
      const [a, b] = Array.from(points.values());
      const center = midpoint(a, b);
      const span = Math.max(1, distance(a, b));
      zoomTo((pinch.zoom * span) / pinch.span, pinch.center, center);
      pinch = { center, span, zoom: scale.current };
    }
    function down(e: PointerEvent) {
      if (e.button !== 0 || points.size >= 2) return;
      area!.setPointerCapture(e.pointerId);
      const p = { x: e.clientX, y: e.clientY };
      points.set(e.pointerId, p);
      started = e.timeStamp;
      tap = p;
      if (points.size === 2) {
        tap = last = undefined;
        const [a, b] = Array.from(points.values());
        pinch = {
          center: midpoint(a, b),
          span: Math.max(1, distance(a, b)),
          zoom: scale.current,
        };
      }
    }
    function move(e: PointerEvent) {
      const old = points.get(e.pointerId);
      if (!old) return;
      const p = { x: e.clientX, y: e.clientY };
      points.set(e.pointerId, p);
      if (tap && distance(tap, p) > 7) tap = last = undefined;
      if (points.size === 2) {
        if (!frame) frame = requestAnimationFrame(flush);
      } else if (!tap) {
        area!.scrollBy(old.x - p.x, old.y - p.y);
      }
    }
    function end(e: PointerEvent) {
      if (!points.has(e.pointerId)) return;
      if (frame) flush();
      points.delete(e.pointerId);
      pinch = undefined;
      if (tap && e.type === "pointerup" && e.timeStamp - started < 300) {
        if (
          last &&
          e.timeStamp - last.time < 340 &&
          distance(last.point, tap) < 28
        ) {
          zoomTo(scale.current > 1 ? 1 : 2, tap);
          last = undefined;
        } else last = { point: tap, time: e.timeStamp };
      } else last = undefined;
      tap = undefined;
    }
    function wheel(e: WheelEvent) {
      if (!e.ctrlKey) return;
      e.preventDefault();
      zoomTo(scale.current * Math.exp(-e.deltaY * 0.01), {
        x: e.clientX,
        y: e.clientY,
      });
    }
    area.addEventListener("pointerdown", down);
    area.addEventListener("pointermove", move);
    area.addEventListener("pointerup", end);
    area.addEventListener("pointercancel", end);
    area.addEventListener("lostpointercapture", end);
    area.addEventListener("wheel", wheel, { passive: false });
    return () => {
      cancelAnimationFrame(frame);
      area.removeEventListener("pointerdown", down);
      area.removeEventListener("pointermove", move);
      area.removeEventListener("pointerup", end);
      area.removeEventListener("pointercancel", end);
      area.removeEventListener("lostpointercapture", end);
      area.removeEventListener("wheel", wheel);
    };
  }, [enabled, zoomTo]);
  return { zoom, zoomTo, viewport };
}

// Render pixels only. No PDF links, scripts, form actions, browser plugin or remote viewer.
async function openPdf(base64: string) {
  const pdf = await import("pdfjs-dist/legacy/build/pdf.mjs");
  // Load the local worker implementation in the same isolated DOM runtime.
  await import("pdfjs-dist/legacy/build/pdf.worker.mjs");
  const data = toByteArray(base64);
  return pdf.getDocument({
    data,
    useWorkerFetch: false,
    useWasm: false,
    useSystemFonts: true,
    stopAtErrors: true,
    canvasMaxAreaInBytes: 32_000_000,
  });
}

export default function RecordViewer({ load, height }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [pdf, setPdf] = useState<PDFDocumentProxy>();
  const [image, setImage] = useState("");
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [page, setPage] = useState(1);
  const { zoom, zoomTo, viewport } = useDocumentZoom(ready && !failed);
  // Expo can recreate the native action proxy on a parent render. Only a new
  // record (keyed by the parent) or an explicit retry should read the file.
  const read = useEffectEvent(load);

  useEffect(() => {
    let active = true;
    let task: Awaited<ReturnType<typeof openPdf>> | undefined;
    async function display() {
      const url = await read();
      if (!active) return;
      if (url.startsWith("data:image/")) {
        setImage(url);
        return;
      }
      if (!url.startsWith("data:application/pdf;base64,")) throw new Error();
      task = await openPdf(url.slice(url.indexOf(",") + 1));
      if (!active) {
        await task.destroy();
        return;
      }
      const doc = await task.promise;
      if (active) setPdf(doc);
    }
    display().catch(() => {
      if (active) setFailed(true);
    });
    return () => {
      active = false;
      void task?.destroy().catch(() => {});
    };
  }, [attempt]);

  useEffect(() => {
    if (!pdf) return;
    let active = true;
    let render: RenderTask | undefined;
    async function draw(doc: PDFDocumentProxy) {
      const sheet = await doc.getPage(page);
      const target = canvas.current;
      if (!active || !target) return;
      const { width, height } = sheet.getViewport({ scale: 1 });
      const scale = Math.min(
        2048 / width,
        3200 / height,
        Math.sqrt(5_000_000 / (width * height)),
      );
      const view = sheet.getViewport({ scale });
      target.width = Math.ceil(view.width);
      target.height = Math.ceil(view.height);
      render = sheet.render({
        canvas: target,
        viewport: view,
        annotationMode: 0,
      });
      await render.promise;
      sheet.cleanup();
      if (active) setReady(true);
    }
    draw(pdf).catch(() => {
      if (active) setFailed(true);
    });
    return () => {
      active = false;
      render?.cancel();
    };
  }, [pdf, page]);

  function changePage(delta: number) {
    setReady(false);
    zoomTo(1);
    setPage(page + delta);
    viewport.current?.scrollTo(0, 0);
  }

  const media: React.CSSProperties = {
    display: "block",
    flexShrink: 0,
    width: zoom * 100 + "%",
    margin: "auto",
    height: "auto",
    visibility: ready ? "visible" : "hidden",
    pointerEvents: "none",
  };
  const control: React.CSSProperties = {
    minWidth: 44,
    minHeight: 44,
    border: 0,
    background: "transparent",
    borderRadius: 24,
    color: "#147D68",
    fontSize: 21,
    cursor: "pointer",
  };
  return (
    <div
      style={{
        height,
        minHeight: 0,
        display: "flex",
        flexDirection: "column",
        color: "#162C35",
        font: "600 14px system-ui, sans-serif",
        userSelect: "none",
        WebkitTouchCallout: "none",
        background: "#E6EDEB",
      }}
      onContextMenu={(event) => event.preventDefault()}
    >
      <style>{`.mb-viewer button:disabled{opacity:.32;cursor:default!important}
        .mb-viewer button:enabled:hover{background:#daeee8!important;color:#075d50!important}
        .mb-viewer button:enabled:active{transform:scale(.94)}
        .mb-viewer button:focus-visible{outline:2px solid #147D68}
        .mb-document:active{cursor:grabbing!important}`}</style>
      <div
        ref={viewport}
        className="mb-document"
        style={{
          flex: 1,
          minHeight: 0,
          overflow: "auto",
          display: "flex",
          position: "relative",
          overscrollBehavior: "contain",
          touchAction: ready ? "none" : "auto",
          cursor: ready ? (zoom > 1 ? "grab" : "zoom-in") : "auto",
          overflowAnchor: "none",
        }}
      >
        {failed ? (
          <div
            role="alert"
            style={{ margin: "auto", textAlign: "center", padding: 12 }}
          >
            Unable to preview this record.
            <br />
            <button
              style={{ ...control, fontSize: 14, fontWeight: 700 }}
              onClick={() => {
                setFailed(false);
                setReady(false);
                setImage("");
                setPdf(undefined);
                setPage(1);
                zoomTo(1);
                setAttempt(attempt + 1);
              }}
            >
              Try again
            </button>
          </div>
        ) : (
          <>
            {!ready && (
              <div
                role="status"
                style={{
                  position: "absolute",
                  inset: 0,
                  display: "grid",
                  placeItems: "center",
                }}
              >
                Opening record…
              </div>
            )}
            {image && (
              <img
                style={media}
                alt="Medical record"
                src={image}
                draggable={false}
                onLoad={() => setReady(true)}
                onError={() => setFailed(true)}
              />
            )}
            {pdf && (
              <canvas
                style={media}
                ref={canvas}
                role="img"
                aria-label={"Medical record page " + page}
              />
            )}
          </>
        )}
      </div>
      {!failed && (
        <div
          className="mb-viewer"
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            gap: 8,
            flexWrap: "wrap",
            background: "#fff",
            padding: "9px 4px",
            borderTop: "1px solid #DFE9E5",
          }}
        >
          {pdf && pdf.numPages > 1 && (
            <div style={{ display: "flex", alignItems: "center" }}>
              <button
                style={control}
                aria-label="Previous page"
                disabled={!ready || page === 1}
                onClick={() => changePage(-1)}
              >
                ‹
              </button>
              <span aria-live="polite">
                {page} / {pdf.numPages}
              </span>
              <button
                style={control}
                aria-label="Next page"
                disabled={!ready || page === pdf.numPages}
                onClick={() => changePage(1)}
              >
                ›
              </button>
            </div>
          )}
          <div
            style={{
              display: "flex",
              alignItems: "center",
              borderRadius: 28,
              padding: 2,
              background: "#EDF5F2",
              border: "1px solid #DFECE7",
            }}
          >
            <button
              style={control}
              aria-label="Zoom out"
              disabled={!ready || zoom === 1}
              onClick={() => zoomTo(zoom - 0.5)}
            >
              −
            </button>
            <button
              style={{
                ...control,
                fontSize: 14,
                fontWeight: 700,
                minWidth: 74,
                color: "#153B36",
                fontVariantNumeric: "tabular-nums",
              }}
              aria-label="Fit to width"
              title="Fit to width"
              disabled={!ready}
              onClick={() => zoomTo(1)}
            >
              {Math.round(zoom * 100)}%
            </button>
            <button
              style={{ ...control, background: "#147D68", color: "white" }}
              aria-label="Zoom in"
              disabled={!ready || zoom === 4}
              onClick={() => zoomTo(zoom + 0.5)}
            >
              +
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
