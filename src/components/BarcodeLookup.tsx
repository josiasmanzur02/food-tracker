import { useEffect, useRef, useState } from 'react';
import { lookupBarcode, type BarcodeFood, type ScannedBarcode } from '../services/barcodeFood';

interface BarcodeLookupProps {
  onLookupStart: () => void;
  onFoodFound: (food: BarcodeFood) => void;
  onAddManually: () => void;
}

function nativeScanner() {
  return (window as Window & {
    webkit?: { messageHandlers?: { foodBarcode?: {
      postMessage: (body: object) => Promise<ScannedBarcode | null>;
    } } };
  }).webkit?.messageHandlers?.foodBarcode;
}

export function BarcodeLookup({ onLookupStart, onFoodFound, onAddManually }: BarcodeLookupProps) {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState<'camera' | 'lookup' | null>(null);
  const [showPreview, setShowPreview] = useState(false);
  const [error, setError] = useState('');
  const operation = useRef<AbortController | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);

  useEffect(() => () => {
    const controller = operation.current;
    operation.current = null;
    controller?.abort();
  }, []);

  async function findProduct(input: string, isUpce?: boolean) {
    operation.current?.abort();
    const controller = new AbortController();
    operation.current = controller;
    setShowPreview(false);
    setBusy('lookup');
    setError('');
    setCode(input);
    onLookupStart();
    try {
      const food = await lookupBarcode(input, controller.signal, isUpce);
      if (!controller.signal.aborted) onFoodFound(food);
    } catch (error) {
      if (!controller.signal.aborted) {
        setError(error instanceof Error ? error.message : 'Barcode lookup failed. Try again.');
      }
    } finally {
      if (operation.current === controller) {
        operation.current = null;
        setBusy(null);
      }
    }
  }

  function stopCamera() {
    operation.current?.abort();
    operation.current = null;
    setShowPreview(false);
    setBusy(null);
  }

  async function openCamera() {
    if (operation.current) return;
    const controller = new AbortController();
    operation.current = controller;
    setBusy('camera');
    setError('');
    onLookupStart();
    const native = nativeScanner();

    try {
      let barcode: ScannedBarcode | null;
      if (native) {
        barcode = await native.postMessage({});
      } else {
        const video = videoRef.current;
        if (!video || !navigator.mediaDevices?.getUserMedia) {
          setError('Camera scanning is unavailable here. Open the app over HTTPS or enter the barcode below.');
          return;
        }
        setShowPreview(true);
        const { scanBrowserBarcode } = await import('../services/browserBarcodeScanner');
        if (controller.signal.aborted) return;
        barcode = await scanBrowserBarcode(video, controller.signal);
      }
      if (!controller.signal.aborted && barcode) void findProduct(barcode.code, barcode.isUpce);
    } catch (error) {
      if (!controller.signal.aborted) {
        const denied = error instanceof DOMException && error.name === 'NotAllowedError';
        setError(denied
          ? 'Camera permission was denied. Allow camera access in your browser or enter the barcode below.'
          : 'Couldn’t open or read from the camera. Check camera access or enter the barcode below.');
      }
    } finally {
      if (operation.current === controller) stopCamera();
    }
  }

  return (
    <div className="barcode-lookup">
      <div className="barcode-preview" hidden={!showPreview}>
        <video ref={videoRef} muted playsInline aria-label="Barcode camera preview" />
        <div className="barcode-preview__guide" aria-hidden="true" />
      </div>
      {showPreview ? (
        <div className="barcode-lookup">
          <p className="sheet-form__hint">Hold the barcode horizontally inside the frame.</p>
          <button type="button" className="button button--secondary" onClick={stopCamera}>Stop camera</button>
        </div>
      ) : (
        <button type="button" className="button button--primary" disabled={busy !== null} onClick={openCamera}>
          Open camera
        </button>
      )}
      <form className="food-search__form" onSubmit={(event) => {
        event.preventDefault();
        void findProduct(code);
      }}>
        <label className="field">
          <span>Barcode number</span>
          <input
            type="text"
            inputMode="numeric"
            autoComplete="off"
            maxLength={32}
            value={code}
            disabled={busy === 'lookup'}
            onChange={(event) => { setCode(event.target.value); setError(''); }}
            required
          />
        </label>
        <button type="submit" className="button button--secondary" disabled={busy === 'lookup'}>Look up barcode</button>
      </form>
      {busy === 'lookup' && <p className="sheet-form__hint" role="status">Looking up product…</p>}
      {error && (
        <>
          <p className="form-message form-message--error" role="alert">{error}</p>
          <button type="button" className="button button--ghost" onClick={onAddManually}>Add calories manually</button>
        </>
      )}
    </div>
  );
}
