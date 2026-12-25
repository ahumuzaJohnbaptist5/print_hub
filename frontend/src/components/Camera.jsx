import { useEffect, useRef, useState } from 'react';
import { Button } from './ui';

/** Enhance a scanned page: greyscale + contrast stretch (pure canvas, works in every browser). */
export function enhanceScan(canvas, contrast = 1.55, brightness = 18) {
  const ctx = canvas.getContext('2d');
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const g = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    const v = Math.max(0, Math.min(255, (g - 128) * contrast + 128 + brightness));
    d[i] = d[i + 1] = d[i + 2] = v;
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}

/** Fill a canvas with the cover-fit crop of an image/video to a target aspect ratio. */
export function drawCover(source, sw, sh, outW, outH, canvas) {
  canvas.width = outW; canvas.height = outH;
  const ctx = canvas.getContext('2d');
  const target = outW / outH; const ratio = sw / sh;
  let cw = sw; let ch = sh; let cx = 0; let cy = 0;
  if (ratio > target) { cw = sh * target; cx = (sw - cw) / 2; } else { ch = sw / target; cy = (sh - ch) / 2; }
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, outW, outH);
  ctx.drawImage(source, cx, cy, cw, ch, 0, 0, outW, outH);
  return canvas;
}

/**
 * Live camera with a capture button. `process(canvas, video)` receives the frame and returns a data URL.
 * Falls back to a file picker when the camera is unavailable or permission is denied.
 */
export default function Camera({ onCapture, aspect = 3 / 4, guide = false, facing = 'user', mirror = false, label = 'Take photo', process }) {
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const [error, setError] = useState('');
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (!navigator.mediaDevices?.getUserMedia) { setError('Camera is not available in this browser. Choose a photo instead.'); return; }
      try {
        const s = await navigator.mediaDevices.getUserMedia({ video: { facingMode: facing, width: { ideal: 1920 }, height: { ideal: 1440 } }, audio: false });
        if (cancelled) { s.getTracks().forEach((t) => t.stop()); return; }
        streamRef.current = s;
        if (videoRef.current) { videoRef.current.srcObject = s; videoRef.current.play().catch(() => {}); }
        setReady(true);
      } catch (e) {
        setError(e.name === 'NotAllowedError' ? 'Camera permission was denied. Allow it in your browser settings, or choose a photo instead.' : 'Could not start the camera. Choose a photo instead.');
      }
    })();
    return () => { cancelled = true; streamRef.current?.getTracks().forEach((t) => t.stop()); };
  }, [facing]);

  const snap = () => {
    const v = videoRef.current;
    if (!v || !v.videoWidth) return;
    const outH = 1200; const outW = Math.round(outH * aspect);
    const c = document.createElement('canvas');
    drawCover(v, v.videoWidth, v.videoHeight, outW, outH, c);
    onCapture(process ? process(c, v) : c.toDataURL('image/jpeg', 0.92));
  };

  const fromFile = (e) => {
    const f = e.target.files?.[0];
    if (!f) return;
    const img = new Image();
    img.onload = () => {
      const outH = 1200; const outW = Math.round(outH * aspect);
      const c = document.createElement('canvas');
      drawCover(img, img.naturalWidth, img.naturalHeight, outW, outH, c);
      onCapture(process ? process(c, img) : c.toDataURL('image/jpeg', 0.92));
      URL.revokeObjectURL(img.src);
    };
    img.src = URL.createObjectURL(f);
  };

  return (
    <div className="stack">
      {!error && (
        <div className="camera" style={{ aspectRatio: String(aspect) }}>
          <video ref={videoRef} playsInline muted style={mirror ? { transform: 'scaleX(-1)' } : undefined} />
          {guide && <div className="guide" aria-hidden="true" />}
        </div>
      )}
      {error && <div className="alert">{error}</div>}
      <div className="row">
        {!error && <Button variant="primary" onClick={snap} disabled={!ready}>{label}</Button>}
        <label className="btn ghost" style={{ cursor: 'pointer' }}>
          Choose a photo
          <input type="file" accept="image/*" capture={facing === 'user' ? 'user' : 'environment'} onChange={fromFile} className="sr-only" />
        </label>
      </div>
    </div>
  );
}
