import { useEffect, useState } from 'react';
import QRCode from 'qrcode';

/** Renders text as a QR code image. The text never leaves the browser. */
export default function QrCode({ text, size = 220, label = 'QR code' }) {
  const [src, setSrc] = useState('');
  useEffect(() => {
    let live = true;
    QRCode.toDataURL(text, { width: size * 2, margin: 1, errorCorrectionLevel: 'M', color: { dark: '#0f1d3a', light: '#ffffff' } })
      .then((u) => { if (live) setSrc(u); })
      .catch(() => { if (live) setSrc(''); });
    return () => { live = false; };
  }, [text, size]);
  if (!src) return <div className="qr qr-empty" style={{ width: size, height: size }} aria-hidden="true" />;
  return <img className="qr" src={src} width={size} height={size} alt={label} />;
}
