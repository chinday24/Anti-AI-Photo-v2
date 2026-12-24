import { releaseThumbnail } from '../components/Thumbnail';
import { releaseFaceDetection } from './faceDetector';
import { releaseFaceMeshCache } from './faceMeshLips';
import { releaseAiPatch } from './lamaInpainter';
import { releasePersonMask } from './personSegmenter';

/**
 * Drop every per-photo cache (preview, face / person masks, AI repairs) for a photo that was
 * removed, so long sessions with thousands of photos do not keep their memory alive.
 */
export function releasePhotoMemory(src: string): void {
  if (!src) return;
  releaseThumbnail(src);
  releaseFaceDetection(src);
  releaseFaceMeshCache(src);
  releaseAiPatch(src);
  releasePersonMask(src);
}
