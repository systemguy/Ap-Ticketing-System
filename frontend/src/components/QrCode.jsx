import { useEffect, useState } from 'react';
import QRCode from 'qrcode';

// Draws a QR code as SVG. The SVG comes from the qrcode library, built from our own link text.
export default function QrCode({ value, size = 160, label }) {
  const [svg, setSvg] = useState('');
  useEffect(() => {
    let live = true;
    QRCode.toString(value, { type: 'svg', margin: 1, errorCorrectionLevel: 'M', color: { dark: '#1c1c1c', light: '#ffffff' } })
      .then((s) => live && setSvg(s))
      .catch(() => live && setSvg(''));
    return () => { live = false; };
  }, [value]);
  return (
    <span
      className="qr"
      role="img"
      aria-label={label || `QR code for ${value}`}
      style={{ width: size, height: size }}
      // eslint-disable-next-line react/no-danger
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  );
}
