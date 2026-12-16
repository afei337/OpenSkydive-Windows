"""Record one Chinese utterance from the default microphone and transcribe it with faster-whisper."""

import argparse
import base64
import collections
import os
import sys
import time
import wave

sys.stdout.reconfigure(encoding="utf-8", errors="replace")


def fail(message):
    print("ERROR:" + message, flush=True)
    raise SystemExit(1)


parser = argparse.ArgumentParser()
parser.add_argument("--model", default=r"D:\Apps\whisper-models\faster-whisper-small")
parser.add_argument("--language", default="zh")
parser.add_argument("--max-seconds", type=float, default=15.0)
parser.add_argument("--silence", type=float, default=0.9)
parser.add_argument("--input-device", type=int, default=int(os.environ.get("OPENSKYDIVE_VOICE_INPUT", "-1")))
parser.add_argument("--wav-file", default=os.environ.get("OPENSKYDIVE_VOICE_WAV", ""))
args = parser.parse_args()

try:
    import numpy as np
    import sounddevice as sd
except Exception as exc:
    fail("缺少 Python 语音依赖: " + str(exc))

sample_rate = 16000
block_size = 480


def load_wav(path):
    with wave.open(path, "rb") as wf:
        fs = wf.getframerate()
        channels = wf.getnchannels()
        data = np.frombuffer(wf.readframes(wf.getnframes()), dtype=np.int16).astype(np.float32) / 32768.0
    if channels > 1:
        data = data.reshape(-1, channels).mean(axis=1)
    if fs != sample_rate:
        idx = np.arange(0, len(data) * sample_rate / fs) * fs / sample_rate
        data = np.interp(idx, np.arange(len(data)), data).astype(np.float32)
    return data


print("STATUS:正在听写…", flush=True)
if args.wav_file:
    try:
        audio = load_wav(args.wav_file)
    except Exception as exc:
        fail("无法读取语音文件: " + str(exc))
else:
    try:
        device = args.input_device if args.input_device >= 0 else None
        stream = sd.InputStream(samplerate=sample_rate, channels=1, dtype="float32", blocksize=block_size, device=device)
        with stream:
            prebuffer = collections.deque(maxlen=10)
            noise = []
            frames = []
            started = False
            silence = 0.0
            speech = 0.0
            threshold = 0.015
            t0 = time.time()
            while True:
                data, _ = stream.read(block_size)
                block = np.asarray(data, dtype=np.float32).reshape(-1)
                rms = float(np.sqrt(np.mean(block * block) + 1e-12))
                elapsed = time.time() - t0
                if not started:
                    prebuffer.append(block.copy())
                    noise.append(rms)
                    threshold = max(0.012, float(np.median(noise)) * 3.0)
                    if len(noise) >= 3 and rms > threshold and elapsed > 0.15:
                        started = True
                        frames = list(prebuffer)
                    elif elapsed > 8.0:
                        fail("没有检测到语音，请靠近麦克风重试")
                else:
                    frames.append(block.copy())
                    speech += block_size / sample_rate
                    if rms > threshold:
                        silence = 0.0
                    else:
                        silence += block_size / sample_rate
                    if silence >= args.silence or speech >= args.max_seconds:
                        break
    except Exception as exc:
        fail("无法读取默认麦克风: " + str(exc))
    audio = np.concatenate(frames).astype(np.float32) if frames else np.zeros(0, dtype=np.float32)
    if len(audio) < sample_rate * 0.2:
        fail("录音太短")

print("STATUS:正在转写…", flush=True)
try:
    from faster_whisper import WhisperModel
    model = WhisperModel(args.model, device="cpu", compute_type="int8")
    segments, _ = model.transcribe(audio, language=args.language, beam_size=5, vad_filter=False)
    text = "".join(segment.text for segment in segments).strip()
except Exception as exc:
    fail("转写失败: " + str(exc))

if not text:
    fail("没有识别到文字")
print("TEXT_B64:" + base64.b64encode(text.encode("utf-8")).decode("ascii"), flush=True)
