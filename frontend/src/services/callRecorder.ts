/**
 * Optional call recording. Audio stays on the device: nothing in this file
 * can upload it, and the backend only ever learns a file name.
 *
 * Android records a real .m4a with CallRecorderNativePlugin.kt. A browser
 * can't, so there MediaRecorder produces .webm/.ogg and the file is handed to
 * the user as a download.
 */
import { Capacitor } from "@capacitor/core";
import { CallRecorderNative, isAndroid, type NativeRecording } from "./native";

export function isRecordingSupported(): boolean {
  if (isAndroid()) return true;
  return typeof navigator !== "undefined" && !!navigator.mediaDevices?.getUserMedia && "MediaRecorder" in window;
}

export interface SavedRecording {
  reference: string;
  durationSeconds: number;
}

export interface ActiveRecording {
  /** Stops, releases the microphone and saves. Rejects if nothing usable was captured. */
  stop(): Promise<SavedRecording>;
}

export async function startRecording(owner: string): Promise<ActiveRecording> {
  if (isAndroid()) {
    await CallRecorderNative.start({ owner });
    return {
      stop: async () => {
        const recording = await CallRecorderNative.stop();
        return { reference: recording.name, durationSeconds: recording.durationSeconds };
      },
    };
  }
  return startBrowserRecording();
}

async function startBrowserRecording(): Promise<ActiveRecording> {
  if (!isRecordingSupported()) throw new Error("Recording is not supported in this browser.");
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  const mimeType = MediaRecorder.isTypeSupported("audio/webm") ? "audio/webm" : "audio/ogg";
  const recorder = new MediaRecorder(stream, { mimeType });
  const chunks: BlobPart[] = [];
  const startedAt = new Date();
  recorder.ondataavailable = (event) => {
    if (event.data.size > 0) chunks.push(event.data);
  };
  recorder.start();

  return {
    stop: () =>
      new Promise((resolve, reject) => {
        recorder.onstop = () => {
          stream.getTracks().forEach((track) => track.stop());
          const blob = new Blob(chunks, { type: mimeType });
          if (blob.size === 0) {
            reject(new Error("No audio was captured."));
            return;
          }
          const pad = (n: number) => String(n).padStart(2, "0");
          const day = `${startedAt.getFullYear()}-${pad(startedAt.getMonth() + 1)}-${pad(startedAt.getDate())}`;
          const time = [startedAt.getHours(), startedAt.getMinutes(), startedAt.getSeconds()].map(pad).join("-");
          const reference = `${day}_${time}.${mimeType === "audio/webm" ? "webm" : "ogg"}`;
          download(blob, reference);
          resolve({ reference, durationSeconds: Math.round((Date.now() - startedAt.getTime()) / 1000) });
        };
        recorder.stop();
      }),
  };
}

function download(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = name;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

// ---- Saved recordings (Android only; a browser's are in Downloads) ----

export type Recording = NativeRecording & { url: string };

export async function listRecordings(owner: string): Promise<Recording[]> {
  if (!isAndroid()) return [];
  const { recordings } = await CallRecorderNative.list({ owner });
  return recordings.map((item) => ({ ...item, url: Capacitor.convertFileSrc(item.path) }));
}

export const deleteRecording = (owner: string, name: string): Promise<void> =>
  CallRecorderNative.delete({ owner, name });

export async function deleteAllRecordings(owner: string): Promise<void> {
  if (isAndroid()) await CallRecorderNative.deleteAll({ owner });
}
