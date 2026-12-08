export function bodycamBackendOptions(compat, query, webGPU = globalThis.navigator?.gpu) {
  return {
    antialias: !compat,
    forceWebGL: compat || query.has("webgl") || !webGPU,
  };
}

export function bodycamBackend(renderer) {
  return renderer.backend.isWebGPUBackend ? "webgpu" : "webgl2";
}

export function bodycamContactMode(backend) {
  // The half-resolution GTAO path uses depth gather. Keep the WebGL fallback
  // on native shadow maps where that sampling path is not available.
  return backend === "webgpu" ? "gtao" : "shadow-maps";
}

export function frameSummary(values) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const percentile = p => sorted[Math.ceil((sorted.length - 1) * p)];
  return { count: sorted.length, p50: percentile(.5), p95: percentile(.95) };
}

export function createFrameMetrics(renderer, enabled, diagnostics) {
  const backend = bodycamBackend(renderer);
  const canvas = renderer.domElement;
  const intervals = [], submits = [];
  let previous;
  canvas.dataset.backend = backend;
  if (enabled) {
    canvas.bodycamDiagnostics = () => ({
      backend, canvas: [canvas.width, canvas.height],
      frameMs: frameSummary(intervals), submitMs: frameSummary(submits),
      ...diagnostics(),
    });
  }
  return {
    frame(start, end, playing) {
      if (!enabled || !playing) {
        previous = undefined;
        return;
      }
      if (previous !== undefined) {
        intervals.push(start - previous);
        if (intervals.length > 240) intervals.shift();
      }
      submits.push(end - start);
      if (submits.length > 240) submits.shift();
      previous = start;
    },
    dispose() {
      if (enabled) delete canvas.bodycamDiagnostics;
    },
  };
}
