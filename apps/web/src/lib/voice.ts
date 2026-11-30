const sampleRate = 16000;
const maxSeconds = 30;

export function canRecordVoice() {
  return (
    window.isSecureContext &&
    !!navigator.mediaDevices?.getUserMedia &&
    typeof MediaRecorder !== "undefined" &&
    typeof OfflineAudioContext !== "undefined"
  );
}

async function encodeRecording(clip: Blob): Promise<Blob> {
  // Decoding at the target sample rate lets the browser resample its native codec.
  const decoder = new OfflineAudioContext(1, 1, sampleRate);
  const audio = await decoder.decodeAudioData(await clip.arrayBuffer());
  const count = Math.min(audio.length, sampleRate * maxSeconds);
  const bytes = new ArrayBuffer(44 + count * 2);
  const header = new DataView(bytes);
  const tag = (offset: number, value: string) =>
    new Uint8Array(bytes, offset, value.length).set(
      new TextEncoder().encode(value),
    );
  tag(0, "RIFF");
  header.setUint32(4, bytes.byteLength - 8, true);
  tag(8, "WAVEfmt ");
  header.setUint32(16, 16, true);
  header.setUint16(20, 1, true);
  header.setUint16(22, 1, true);
  header.setUint32(24, sampleRate, true);
  header.setUint32(28, sampleRate * 2, true);
  header.setUint16(32, 2, true);
  header.setUint16(34, 16, true);
  tag(36, "data");
  header.setUint32(40, count * 2, true);
  const channels = Array.from({ length: audio.numberOfChannels }, (_, i) =>
    audio.getChannelData(i),
  );
  for (let i = 0; i < count; i++) {
    let sample = 0;
    for (const channel of channels) sample += channel[i];
    sample = Math.min(1, Math.max(-1, sample / channels.length));
    header.setInt16(
      44 + i * 2,
      Math.round(sample * (sample < 0 ? 32768 : 32767)),
      true,
    );
  }
  return new Blob([bytes], { type: "audio/wav" });
}

export async function recordVoice(
  signal: AbortSignal,
  started: (stop: () => void) => void,
  stopped: () => void,
) {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { channelCount: 1 },
  });
  const releaseMic = () => stream.getTracks().forEach((track) => track.stop());
  try {
    signal.throwIfAborted();
    const recorder = new MediaRecorder(stream);
    const clip = await new Promise<Blob>((resolve, reject) => {
      const chunks: Blob[] = [];
      const stop = () => {
        if (recorder.state === "inactive") return;
        recorder.stop();
        releaseMic();
        if (!signal.aborted) stopped();
      };
      const abort = () => {
        stop();
        reject(signal.reason);
      };
      const timer = window.setTimeout(stop, maxSeconds * 1000);
      const cleanup = () => {
        clearTimeout(timer);
        signal.removeEventListener("abort", abort);
      };
      signal.addEventListener("abort", abort, { once: true });
      recorder.ondataavailable = (event) => chunks.push(event.data);
      recorder.onstop = () => {
        cleanup();
        resolve(new Blob(chunks, { type: recorder.mimeType }));
      };
      recorder.onerror = () => {
        cleanup();
        reject(new Error("Microphone recording failed."));
      };
      try {
        recorder.start();
        started(stop);
      } catch (error) {
        cleanup();
        reject(error);
      }
    });
    signal.throwIfAborted();
    return await encodeRecording(clip);
  } finally {
    releaseMic();
  }
}
