using System;
using System.Collections.Generic;
using System.IO;
using System.Net.Sockets;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;

namespace OpenSkydiveHud
{
    /// <summary>Minimal RFC6455 client for ws://127.0.0.1/voice/stream (plain local socket).</summary>
    public sealed class VoiceWebSocket : IDisposable
    {
        TcpClient client;
        NetworkStream stream;
        readonly Random rng = new Random();
        readonly object sendLock = new object();
        public bool Closed { get; private set; }

        public void Connect(string host, int port, string pathAndQuery, int timeoutMs)
        {
            Closed = false;
            client = new TcpClient();
            IAsyncResult ar = client.BeginConnect(host, port, null, null);
            if (!ar.AsyncWaitHandle.WaitOne(timeoutMs))
            {
                try { client.Close(); } catch { }
                throw new Exception("连接语音服务超时");
            }
            client.EndConnect(ar);
            stream = client.GetStream();
            stream.ReadTimeout = timeoutMs;
            stream.WriteTimeout = timeoutMs;

            byte[] nonce = new byte[16];
            rng.NextBytes(nonce);
            string key = Convert.ToBase64String(nonce);
            string req = "GET " + pathAndQuery + " HTTP/1.1\r\nHost: " + host + ":" + port +
                "\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: " + key +
                "\r\nSec-WebSocket-Version: 13\r\n\r\n";
            byte[] b = Encoding.ASCII.GetBytes(req);
            stream.Write(b, 0, b.Length);
            stream.Flush();

            MemoryStream ms = new MemoryStream();
            int matched = 0;
            while (matched < 4)
            {
                int v = stream.ReadByte();
                if (v < 0) throw new Exception("语音服务没有响应");
                ms.WriteByte((byte)v);
                if (v == 13 && matched == 0) matched = 1;
                else if (v == 10 && matched == 1) matched = 2;
                else if (v == 13 && matched == 2) matched = 3;
                else if (v == 10 && matched == 3) matched = 4;
                else matched = (v == 13 ? 1 : 0);
                if (ms.Length > 16384) throw new Exception("语音服务握手响应过长");
            }
            string head = Encoding.ASCII.GetString(ms.ToArray());
            string first = head.Split('\n')[0].Trim();
            if (first.IndexOf(" 101") < 0) throw new Exception("语音服务拒绝 WebSocket: " + first);
        }

        void SendFrame(int opcode, byte[] payload, int offset, int count)
        {
            lock (sendLock)
            {
                if (stream == null || Closed) throw new Exception("语音连接已关闭");
                MemoryStream frame = new MemoryStream(count + 14);
                frame.WriteByte((byte)(0x80 | (opcode & 0x0F)));
                if (count < 126) frame.WriteByte((byte)(0x80 | count));
                else if (count <= 0xFFFF)
                {
                    frame.WriteByte((byte)(0x80 | 126));
                    frame.WriteByte((byte)((count >> 8) & 255));
                    frame.WriteByte((byte)(count & 255));
                }
                else
                {
                    frame.WriteByte((byte)(0x80 | 127));
                    long n = count;
                    for (int i = 7; i >= 0; i--) frame.WriteByte((byte)((n >> (8 * i)) & 255));
                }
                byte[] mask = new byte[4];
                rng.NextBytes(mask);
                frame.Write(mask, 0, 4);
                byte[] masked = new byte[count];
                for (int i = 0; i < count; i++) masked[i] = (byte)(payload[offset + i] ^ mask[i & 3]);
                frame.Write(masked, 0, count);
                byte[] data = frame.ToArray();
                stream.Write(data, 0, data.Length);
                stream.Flush();
            }
        }

        public void SendText(string text)
        {
            byte[] b = Encoding.UTF8.GetBytes(text);
            SendFrame(1, b, 0, b.Length);
        }

        public void SendBinary(byte[] data, int offset, int count)
        {
            SendFrame(2, data, offset, count);
        }

        byte[] ReadExact(int n)
        {
            byte[] buf = new byte[n];
            int got = 0;
            while (got < n)
            {
                int r = stream.Read(buf, got, n - got);
                if (r <= 0) throw new IOException("connection closed");
                got += r;
            }
            return buf;
        }

        /// <summary>One whole text/binary message, or null on timeout/close. Closed says which.</summary>
        public byte[] ReceiveMessage(int timeoutMs)
        {
            if (Closed || stream == null) return null;
            try { stream.ReadTimeout = timeoutMs; } catch { }
            MemoryStream assembled = null;
            try
            {
                while (true)
                {
                    byte[] h = ReadExact(2);
                    bool fin = (h[0] & 0x80) != 0;
                    int op = h[0] & 0x0F;
                    bool masked = (h[1] & 0x80) != 0;
                    long len = h[1] & 0x7F;
                    if (len == 126)
                    {
                        byte[] l2 = ReadExact(2);
                        len = ((long)l2[0] << 8) | l2[1];
                    }
                    else if (len == 127)
                    {
                        byte[] l8 = ReadExact(8);
                        len = 0;
                        for (int i = 0; i < 8; i++) len = (len << 8) | l8[i];
                    }
                    byte[] mask = masked ? ReadExact(4) : null;
                    byte[] data = ReadExact((int)len);
                    if (mask != null) for (int i = 0; i < data.Length; i++) data[i] = (byte)(data[i] ^ mask[i & 3]);
                    if (op == 9)
                    {
                        SendFrame(10, data, 0, data.Length);
                        continue;
                    }
                    if (op == 10) continue;
                    if (op == 8)
                    {
                        Closed = true;
                        return null;
                    }
                    if (op == 1 || op == 2)
                    {
                        if (fin) return data;
                        assembled = new MemoryStream();
                        assembled.Write(data, 0, data.Length);
                        continue;
                    }
                    if (op == 0 && assembled != null)
                    {
                        assembled.Write(data, 0, data.Length);
                        if (fin) return assembled.ToArray();
                    }
                }
            }
            catch (IOException ex)
            {
                SocketException se = ex.InnerException as SocketException;
                if (se != null && se.SocketErrorCode == SocketError.TimedOut) return null;
                Closed = true;
                return null;
            }
            catch (SocketException se2)
            {
                if (se2.SocketErrorCode == SocketError.TimedOut) return null;
                Closed = true;
                return null;
            }
            catch
            {
                Closed = true;
                return null;
            }
        }

        public void Close()
        {
            if (Closed) return;
            Closed = true;
            try { SendFrame(8, new byte[0], 0, 0); } catch { }
            try { if (stream != null) stream.Close(); } catch { }
            try { if (client != null) client.Close(); } catch { }
        }

        public void Dispose() { Close(); }
    }

    /// <summary>
    /// Ported from upstream app-win LocalAsr.cs: streams 16 kHz mono PCM to the service's local
    /// sherpa-onnx voice model over /voice/stream, 100 ms Float32 LE frames, then "Done".
    /// Callbacks arrive on a background thread.
    /// </summary>
    public sealed class LocalAsrClient : IDisposable
    {
        const int ChunkSamples = 1600; // 100 ms at 16 kHz

        readonly string host;
        readonly int port;
        readonly string pathAndQuery;
        readonly Action<string> onPartial;
        readonly Action<string> onUtterance;
        readonly Action onFinished;
        readonly Action<string> onError;
        readonly object gate = new object();
        readonly List<float> pending = new List<float>();
        readonly JavaScriptSerializer json = new JavaScriptSerializer();
        VoiceWebSocket ws;
        volatile bool connected;
        volatile bool finished;
        volatile bool over;
        volatile bool cancelled;
        int lastSegment = -1;
        Thread thread;

        public LocalAsrClient(string serviceUrl, string model, Action<string> partial, Action<string> utterance, Action finishedCb, Action<string> errorCb)
        {
            onPartial = partial;
            onUtterance = utterance;
            onFinished = finishedCb;
            onError = errorCb;
            Uri u = new Uri(serviceUrl);
            host = u.Host;
            port = u.Port;
            pathAndQuery = "/voice/stream?model=" + Uri.EscapeDataString(model ?? "");
            thread = new Thread(ConnectAndReceive);
            thread.IsBackground = true;
            thread.Start();
        }

        void ConnectAndReceive()
        {
            try
            {
                ws = new VoiceWebSocket();
                ws.Connect(host, port, pathAndQuery, 8000);
                connected = true;
                lock (gate)
                {
                    SendPendingLocked();
                    if (finished) TrySendDoneLocked();
                }
            }
            catch (Exception ex)
            {
                Fail(ex.Message);
                return;
            }
            while (!over && !cancelled)
            {
                byte[] msg = ws.ReceiveMessage(500);
                if (msg == null)
                {
                    if (ws.Closed && !over && !cancelled) Fail("语音服务已关闭连接");
                    continue;
                }
                string text = Encoding.UTF8.GetString(msg);
                if (!Handle(text)) break;
            }
        }

        public void AppendPcm(byte[] pcm)
        {
            if (finished || over || cancelled) return;
            if (pcm == null || pcm.Length < 2) return;
            float[] samples = new float[pcm.Length / 2];
            for (int i = 0; i < samples.Length; i++) samples[i] = BitConverter.ToInt16(pcm, i * 2) / 32768f;
            lock (gate)
            {
                pending.AddRange(samples);
                if (pending.Count > 16000 * 30) pending.RemoveRange(0, pending.Count - 16000 * 30);
                if (connected) SendPendingLocked();
            }
        }

        void SendPendingLocked()
        {
            if (!connected || ws == null || ws.Closed) return;
            while (pending.Count >= ChunkSamples)
            {
                SendSamplesLocked(pending.GetRange(0, ChunkSamples));
                pending.RemoveRange(0, ChunkSamples);
            }
        }

        void SendSamplesLocked(List<float> samples)
        {
            byte[] bytes = new byte[samples.Count * 4];
            for (int i = 0; i < samples.Count; i++)
            {
                byte[] f = BitConverter.GetBytes(samples[i]);
                Buffer.BlockCopy(f, 0, bytes, i * 4, 4);
            }
            ws.SendBinary(bytes, 0, bytes.Length);
        }

        void TrySendDoneLocked()
        {
            if (!connected || ws == null || ws.Closed) return;
            if (finished && pending.Count > 0)
            {
                SendSamplesLocked(pending);
                pending.Clear();
            }
            if (finished) ws.SendText("Done");
        }

        public void Finish()
        {
            lock (gate)
            {
                if (finished || over || cancelled) return;
                finished = true;
                try { TrySendDoneLocked(); } catch (Exception ex) { Fail(ex.Message); }
            }
            Thread watchdog = new Thread(delegate()
            {
                Thread.Sleep(12000);
                if (!over && !cancelled)
                {
                    over = true;
                    Action cb = onFinished;
                    if (cb != null) cb();
                }
            });
            watchdog.IsBackground = true;
            watchdog.Start();
        }

        bool Handle(string message)
        {
            Dictionary<string, object> d;
            try { d = json.Deserialize<Dictionary<string, object>>(message); }
            catch { return true; }
            if (d == null) return true;
            object v;
            if (d.TryGetValue("error", out v) && v != null)
            {
                Fail(Convert.ToString(v));
                return false;
            }
            string text = d.TryGetValue("text", out v) && v != null ? Convert.ToString(v).Trim() : "";
            int segment = 0;
            if (d.TryGetValue("segment", out v) && v != null) int.TryParse(Convert.ToString(v), out segment);
            bool isFinal = d.TryGetValue("is_final", out v) && v is bool && (bool)v;
            bool isEof = d.TryGetValue("is_eof", out v) && v is bool && (bool)v;
            if (isFinal)
            {
                if (text.Length > 0 && (segment != lastSegment || !isEof))
                {
                    lastSegment = segment;
                    Action<string> cb = onUtterance;
                    if (cb != null) cb(text);
                }
                if (isEof)
                {
                    over = true;
                    Action cb2 = onFinished;
                    if (cb2 != null) cb2();
                    return false;
                }
                Action<string> p = onPartial;
                if (p != null) p("");
            }
            else
            {
                Action<string> p2 = onPartial;
                if (p2 != null) p2(text);
            }
            return true;
        }

        void Fail(string message)
        {
            if (over || cancelled) return;
            over = true;
            Action<string> cb = onError;
            if (cb != null) cb(message ?? "error");
        }

        public void Cancel()
        {
            cancelled = true;
            over = true;
            try { if (ws != null) ws.Close(); } catch { }
        }

        public void Dispose()
        {
            Cancel();
            try { if (ws != null) ws.Dispose(); } catch { }
        }
    }
}
