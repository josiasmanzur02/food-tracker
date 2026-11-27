import BarcodeFormat from '@zxing/library/esm/core/BarcodeFormat';
import BinaryBitmap from '@zxing/library/esm/core/BinaryBitmap';
import DecodeHintType from '@zxing/library/esm/core/DecodeHintType';
import GlobalHistogramBinarizer from '@zxing/library/esm/core/common/GlobalHistogramBinarizer';
import MultiFormatOneDReader from '@zxing/library/esm/core/oned/MultiFormatOneDReader';
import NotFoundException from '@zxing/library/esm/core/NotFoundException';
import RGBLuminanceSource from '@zxing/library/esm/core/RGBLuminanceSource';
import type { ScannedBarcode } from './barcodeFood';

const hints = new Map([[DecodeHintType.POSSIBLE_FORMATS, [
  BarcodeFormat.EAN_8, BarcodeFormat.EAN_13, BarcodeFormat.UPC_A,
  BarcodeFormat.UPC_E, BarcodeFormat.ITF
]]]);

export async function scanBrowserBarcode(
  video: HTMLVideoElement,
  signal: AbortSignal
): Promise<ScannedBarcode | null> {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: false,
    video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 } }
  });
  function releaseCamera() {
    stream.getTracks().forEach((track) => track.stop());
    if (video.srcObject === stream) video.srcObject = null;
  }
  signal.addEventListener('abort', releaseCamera, { once: true });

  try {
    if (signal.aborted) return null;
    video.srcObject = stream;
    await video.play();
    if (signal.aborted) return null;

    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) throw new Error('Camera preview is unavailable.');
    const pixels = context;
    const reader = new MultiFormatOneDReader(hints);

    return await new Promise<ScannedBarcode | null>((resolve, reject) => {
      let timer: ReturnType<typeof setTimeout>;
      const camera = stream.getVideoTracks()[0];
      function cleanup() {
        clearTimeout(timer);
        signal.removeEventListener('abort', cancel);
        camera.removeEventListener('ended', interrupted);
      }
      function cancel() {
        cleanup();
        resolve(null);
      }
      function interrupted() {
        cleanup();
        reject(new Error('The camera stopped.'));
      }
      function readFrame() {
        if (video.videoWidth && video.videoHeight && video.readyState >= 2) {
          try {
            const frameHeight = Math.round(video.videoHeight / 2);
            const width = Math.min(video.videoWidth, 960);
            const height = Math.max(1, Math.round(frameHeight * width / video.videoWidth));
            if (canvas.width !== width || canvas.height !== height) {
              canvas.width = width;
              canvas.height = height;
            }
            pixels.drawImage(video, 0, Math.floor(frameHeight / 2), video.videoWidth, frameHeight, 0, 0, width, height);
            const rgba = pixels.getImageData(0, 0, width, height).data;
            const luma = new Uint8ClampedArray(width * height);
            for (let pixel = 0; pixel < luma.length; pixel++) {
              const offset = pixel * 4;
              luma[pixel] = (rgba[offset] + 2 * rgba[offset + 1] + rgba[offset + 2]) / 4;
            }
            const bitmap = new BinaryBitmap(new GlobalHistogramBinarizer(new RGBLuminanceSource(luma, width, height)));
            const result = reader.decode(bitmap, hints);
            const code = result.getText();
            if (result.getBarcodeFormat() !== BarcodeFormat.ITF || code.length === 14) {
              cleanup();
              resolve({ code, isUpce: result.getBarcodeFormat() === BarcodeFormat.UPC_E });
              return;
            }
          } catch (error) {
            if (!(error instanceof NotFoundException)) {
              cleanup();
              reject(error);
              return;
            }
          }
        }
        timer = setTimeout(readFrame, 140);
      }

      signal.addEventListener('abort', cancel, { once: true });
      camera.addEventListener('ended', interrupted, { once: true });
      if (camera.readyState === 'ended') interrupted();
      else readFrame();
    });
  } finally {
    signal.removeEventListener('abort', releaseCamera);
    releaseCamera();
  }
}
