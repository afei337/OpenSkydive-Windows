using System;
using System.Collections.Generic;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;

namespace OpenSkydiveHud
{
    /// <summary>
    /// Ported from upstream app-win MicCapture.cs: 16 kHz mono 16-bit PCM from the default Windows
    /// microphone through winmm.dll (or OPENSKYDIVE_VOICE_FILE for a scripted take), emitting raw
    /// PCM chunks and a 0.12-1.0 level for the UI.
    /// </summary>
    public sealed class VoiceMicCapture : IDisposable
    {
        const int SampleRate = 16000;
        const int BufferCount = 4;
        const int BufferBytes = 3200; // 100 ms of 16 kHz mono s16le
        const uint CALLBACK_FUNCTION = 0x00030000;
        const uint WIM_DATA = 0x3C0;
        const uint WAVE_MAPPER = unchecked((uint)-1);

        [StructLayout(LayoutKind.Sequential)]
        struct WAVEFORMATEX
        {
            public ushort wFormatTag, nChannels;
            public uint nSamplesPerSec, nAvgBytesPerSec;
            public ushort nBlockAlign, wBitsPerSample, cbSize;
        }

        [StructLayout(LayoutKind.Sequential)]
        struct WAVEHDR
        {
            public IntPtr lpData;
            public uint dwBufferLength, dwBytesRecorded;
            public IntPtr dwUser;
            public uint dwFlags, dwLoops;
            public IntPtr lpNext, reserved;
        }

        delegate void WaveInProc(IntPtr hwi, uint uMsg, IntPtr dwInstance, IntPtr dwParam1, IntPtr dwParam2);

        [DllImport("winmm.dll")] static extern uint waveInOpen(out IntPtr phwi, uint uDeviceID, ref WAVEFORMATEX pwfx, WaveInProc dwCallback, IntPtr dwInstance, uint fdwOpen);
        [DllImport("winmm.dll")] static extern uint waveInPrepareHeader(IntPtr hwi, IntPtr pwh, uint cbwh);
        [DllImport("winmm.dll")] static extern uint waveInUnprepareHeader(IntPtr hwi, IntPtr pwh, uint cbwh);
        [DllImport("winmm.dll")] static extern uint waveInAddBuffer(IntPtr hwi, IntPtr pwh, uint cbwh);
        [DllImport("winmm.dll")] static extern uint waveInStart(IntPtr hwi);
        [DllImport("winmm.dll")] static extern uint waveInReset(IntPtr hwi);
        [DllImport("winmm.dll")] static extern uint waveInClose(IntPtr hwi);

        class BufferRef
        {
            public IntPtr Header;
            public GCHandle Pin;
            public byte[] Data;
        }

        readonly WaveInProc callback;
        readonly List<BufferRef> buffers = new List<BufferRef>();
        IntPtr handle;
        volatile bool running;
        volatile bool scriptedCancelled;
        Action<byte[]> onPcm;
        Action<double> onLevel;

        public VoiceMicCapture() { callback = new WaveInProc(OnWaveIn); }

        public string Start(Action<byte[]> pcm, Action<double> level, string scriptedWavPath)
        {
            Stop();
            onPcm = pcm;
            onLevel = level;
            string envWav = scriptedWavPath;
            if (string.IsNullOrEmpty(envWav)) envWav = Environment.GetEnvironmentVariable("OPENSKYDIVE_VOICE_FILE");
            if (!string.IsNullOrEmpty(envWav) && File.Exists(envWav))
            {
                running = true;
                scriptedCancelled = false;
                string path = envWav;
                Thread t = new Thread(delegate() { FeedWavFile(path); });
                t.IsBackground = true;
                t.Start();
                return null;
            }

            WAVEFORMATEX fmt = new WAVEFORMATEX();
            fmt.wFormatTag = 1; // PCM
            fmt.nChannels = 1;
            fmt.nSamplesPerSec = SampleRate;
            fmt.wBitsPerSample = 16;
            fmt.nBlockAlign = 2;
            fmt.nAvgBytesPerSec = SampleRate * 2;
            fmt.cbSize = 0;
            uint res = waveInOpen(out handle, WAVE_MAPPER, ref fmt, callback, IntPtr.Zero, CALLBACK_FUNCTION);
            if (res != 0) return "无法打开麦克风 (winmm error " + res + ")";

            uint hdrSize = (uint)Marshal.SizeOf(typeof(WAVEHDR));
            for (int i = 0; i < BufferCount; i++)
            {
                byte[] buf = new byte[BufferBytes];
                GCHandle pin = GCHandle.Alloc(buf, GCHandleType.Pinned);
                IntPtr hdrPtr = Marshal.AllocHGlobal((int)hdrSize);
                WAVEHDR hdr = new WAVEHDR();
                hdr.lpData = pin.AddrOfPinnedObject();
                hdr.dwBufferLength = (uint)BufferBytes;
                Marshal.StructureToPtr(hdr, hdrPtr, false);
                waveInPrepareHeader(handle, hdrPtr, hdrSize);
                waveInAddBuffer(handle, hdrPtr, hdrSize);
                BufferRef b = new BufferRef();
                b.Header = hdrPtr; b.Pin = pin; b.Data = buf;
                buffers.Add(b);
            }
            running = true;
            res = waveInStart(handle);
            if (res != 0) { Stop(); return "无法启动麦克风 (winmm error " + res + ")"; }
            return null;
        }

        void OnWaveIn(IntPtr hwi, uint uMsg, IntPtr dwInstance, IntPtr dwParam1, IntPtr dwParam2)
        {
            if (uMsg != WIM_DATA || !running) return;
            try
            {
                WAVEHDR hdr = (WAVEHDR)Marshal.PtrToStructure(dwParam1, typeof(WAVEHDR));
                if (hdr.dwBytesRecorded > 0)
                {
                    byte[] chunk = new byte[hdr.dwBytesRecorded];
                    Marshal.Copy(hdr.lpData, chunk, 0, chunk.Length);
                    Action<byte[]> pcm = onPcm;
                    Action<double> level = onLevel;
                    if (pcm != null) pcm(chunk);
                    if (level != null) level(ComputeRms(chunk));
                }
                if (running) waveInAddBuffer(hwi, dwParam1, (uint)Marshal.SizeOf(typeof(WAVEHDR)));
            }
            catch { }
        }

        void FeedWavFile(string path)
        {
            try
            {
                byte[] raw = File.ReadAllBytes(path);
                int offset = raw.Length > 44 && raw[0] == (byte)'R' && raw[1] == (byte)'I' ? 44 : 0;
                while (offset < raw.Length && running && !scriptedCancelled)
                {
                    int len = Math.Min(BufferBytes, raw.Length - offset);
                    byte[] chunk = new byte[len];
                    Buffer.BlockCopy(raw, offset, chunk, 0, len);
                    Action<byte[]> pcm = onPcm;
                    Action<double> level = onLevel;
                    if (pcm != null) pcm(chunk);
                    if (level != null) level(ComputeRms(chunk));
                    offset += len;
                    Thread.Sleep(100);
                }
                byte[] silence = new byte[BufferBytes];
                for (int i = 0; i < 20 && running && !scriptedCancelled; i++)
                {
                    Action<byte[]> pcm = onPcm;
                    Action<double> level = onLevel;
                    if (pcm != null) pcm(silence);
                    if (level != null) level(0.12);
                    Thread.Sleep(100);
                }
            }
            catch { }
        }

        public static double ComputeRms(byte[] pcm16)
        {
            if (pcm16 == null || pcm16.Length < 2) return 0.12;
            double sum = 0;
            int count = pcm16.Length / 2;
            for (int i = 0; i < count; i++)
            {
                short sample = (short)(pcm16[i * 2] | (pcm16[i * 2 + 1] << 8));
                double norm = sample / 32768.0;
                sum += norm * norm;
            }
            double rms = Math.Sqrt(sum / count);
            double v = rms * 12.0;
            if (v < 0.12) return 0.12;
            if (v > 1.0) return 1.0;
            return v;
        }

        public void Stop()
        {
            running = false;
            scriptedCancelled = true;
            if (handle != IntPtr.Zero)
            {
                IntPtr h = handle;
                handle = IntPtr.Zero;
                try { waveInReset(h); } catch { }
                uint hdrSize = (uint)Marshal.SizeOf(typeof(WAVEHDR));
                foreach (BufferRef b in buffers)
                {
                    try { waveInUnprepareHeader(h, b.Header, hdrSize); } catch { }
                    try { Marshal.FreeHGlobal(b.Header); } catch { }
                    if (b.Pin.IsAllocated) b.Pin.Free();
                }
                buffers.Clear();
                try { waveInClose(h); } catch { }
            }
            onPcm = null;
            onLevel = null;
        }

        public void Dispose() { Stop(); }
    }
}
