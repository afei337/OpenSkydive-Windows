using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Collections.Generic;

class WxImgKeyScan {
    [DllImport("kernel32.dll", SetLastError=true)] static extern IntPtr OpenProcess(uint access, bool inherit, int pid);
    [DllImport("kernel32.dll", SetLastError=true)] static extern IntPtr VirtualQueryEx(IntPtr h, UIntPtr addr, out MBI mbi, UIntPtr len);
    [DllImport("kernel32.dll", SetLastError=true)] static extern bool ReadProcessMemory(IntPtr h, UIntPtr addr, byte[] buf, UIntPtr size, out UIntPtr read);
    [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);

    [StructLayout(LayoutKind.Sequential)]
    struct MBI { public UIntPtr BaseAddress, AllocationBase; public uint AllocationProtect, a1; public UIntPtr RegionSize; public uint State, Protect, Type, a2; }

    static byte[] S = new byte[256], InvS = new byte[256];
    static byte[] M9 = new byte[256], M11 = new byte[256], M13 = new byte[256], M14 = new byte[256];

    static byte XTime(byte x) { return (byte)((x << 1) ^ (((x & 0x80) != 0) ? 0x1b : 0)); }
    static byte Mul(byte a, byte b) { byte p = 0; for (int i = 0; i < 8; i++) { if ((b & 1) != 0) p ^= a; byte hi = (byte)(a & 0x80); a = (byte)(a << 1); if (hi != 0) a ^= 0x1b; b >>= 1; } return p; }
    static byte Inv(byte a) { if (a == 0) return 0; byte p = 1, b = a; int e = 254; while (e > 0) { if ((e & 1) == 1) p = Mul(p, b); b = Mul(b, b); e >>= 1; } return p; }
    static byte RotL(byte x, int n) { return (byte)((x << n) | (x >> (8 - n))); }
    static void InitTables() {
        for (int i = 0; i < 256; i++) {
            byte inv = Inv((byte)i);
            byte s = (byte)(inv ^ RotL(inv, 1) ^ RotL(inv, 2) ^ RotL(inv, 3) ^ RotL(inv, 4) ^ 0x63);
            S[i] = s; InvS[s] = (byte)i;
            M9[i] = Mul((byte)i, 9); M11[i] = Mul((byte)i, 11); M13[i] = Mul((byte)i, 13); M14[i] = Mul((byte)i, 14);
        }
    }
    static void ExpandKey(byte[] key, int koff, byte[] rk) {
        for (int i = 0; i < 16; i++) rk[i] = key[koff + i];
        byte rcon = 1;
        for (int w = 4; w < 44; w++) {
            byte t0 = rk[(w - 1) * 4], t1 = rk[(w - 1) * 4 + 1], t2 = rk[(w - 1) * 4 + 2], t3 = rk[(w - 1) * 4 + 3];
            if (w % 4 == 0) { byte x = t0; t0 = (byte)(S[t1] ^ rcon); t1 = S[t2]; t2 = S[t3]; t3 = S[x]; rcon = XTime(rcon); }
            rk[w * 4] = (byte)(rk[(w - 4) * 4] ^ t0); rk[w * 4 + 1] = (byte)(rk[(w - 4) * 4 + 1] ^ t1);
            rk[w * 4 + 2] = (byte)(rk[(w - 4) * 4 + 2] ^ t2); rk[w * 4 + 3] = (byte)(rk[(w - 4) * 4 + 3] ^ t3);
        }
    }
    static void InvShiftRows(byte[] s) {
        byte[] t = { s[0],s[1],s[2],s[3], s[4],s[5],s[6],s[7], s[8],s[9],s[10],s[11], s[12],s[13],s[14],s[15] };
        for (int r = 1; r < 4; r++) for (int c = 0; c < 4; c++) s[r + 4 * c] = t[r + 4 * ((c - r + 4) & 3)];
    }
    static void DecryptBlock(byte[] rk, byte[] ct, int off, byte[] outb) {
        byte[] s = new byte[16];
        for (int i = 0; i < 16; i++) s[i] = (byte)(ct[off + i] ^ rk[160 + i]);
        for (int round = 9; round >= 1; round--) {
            InvShiftRows(s);
            for (int i = 0; i < 16; i++) s[i] = InvS[s[i]];
            for (int i = 0; i < 16; i++) s[i] ^= rk[round * 16 + i];
            for (int c = 0; c < 4; c++) {
                byte a0 = s[4 * c], a1 = s[4 * c + 1], a2 = s[4 * c + 2], a3 = s[4 * c + 3];
                s[4 * c] = (byte)(M14[a0] ^ M11[a1] ^ M13[a2] ^ M9[a3]);
                s[4 * c + 1] = (byte)(M9[a0] ^ M14[a1] ^ M11[a2] ^ M13[a3]);
                s[4 * c + 2] = (byte)(M13[a0] ^ M9[a1] ^ M14[a2] ^ M11[a3]);
                s[4 * c + 3] = (byte)(M11[a0] ^ M13[a1] ^ M9[a2] ^ M14[a3]);
            }
        }
        InvShiftRows(s);
        for (int i = 0; i < 16; i++) s[i] = (byte)(InvS[s[i]] ^ rk[i]);
        Array.Copy(s, outb, 16);
    }
    static bool Magic(byte[] p) {
        if (p[0] == 0xFF && p[1] == 0xD8 && p[2] == 0xFF && (p[3] == 0xE0 || p[3] == 0xE1 || p[3] == 0xDB || p[3] == 0xEE || p[3] == 0xC0 || p[3] == 0xC2 || p[3] == 0xC4 || p[3] == 0xFE)) return true;
        if (p[0] == 0x89 && p[1] == 0x50 && p[2] == 0x4E && p[3] == 0x47 && p[4] == 0x0D && p[5] == 0x0A && p[6] == 0x1A && p[7] == 0x0A) return true;
        if (p[0] == (byte)'G' && p[1] == (byte)'I' && p[2] == (byte)'F' && p[3] == (byte)'8' && (p[4] == (byte)'7' || p[4] == (byte)'9') && p[5] == (byte)'a') return true;
        if (p[0] == (byte)'R' && p[1] == (byte)'I' && p[2] == (byte)'F' && p[3] == (byte)'F' && p[8] == (byte)'W' && p[9] == (byte)'E' && p[10] == (byte)'B' && p[11] == (byte)'P') return true;
        if (p[0] == (byte)'w' && p[1] == (byte)'x' && p[2] == (byte)'g' && p[3] == (byte)'f') return true;
        return false;
    }
    static byte[] ReadCt(string dat) {
        using (var f = File.OpenRead(dat)) { f.Seek(15, SeekOrigin.Begin); byte[] b = new byte[16]; f.Read(b, 0, 16); return b; }
    }
    static void InvShiftHot(byte[] s, byte[] t) {
        for (int i = 0; i < 16; i++) t[i] = s[i];
        for (int r = 1; r < 4; r++) for (int c = 0; c < 4; c++) s[r + 4 * c] = t[r + 4 * ((c - r + 4) & 3)];
    }
    static void DecryptHot(byte[] rk, byte[] ct, int off, byte[] s, byte[] t, byte[] outb) {
        for (int i = 0; i < 16; i++) s[i] = (byte)(ct[off + i] ^ rk[160 + i]);
        for (int round = 9; round >= 1; round--) {
            InvShiftHot(s, t);
            for (int i = 0; i < 16; i++) s[i] = InvS[s[i]];
            int ro = round * 16;
            for (int i = 0; i < 16; i++) s[i] ^= rk[ro + i];
            for (int c = 0; c < 4; c++) {
                byte a0 = s[4 * c], a1 = s[4 * c + 1], a2 = s[4 * c + 2], a3 = s[4 * c + 3];
                s[4 * c] = (byte)(M14[a0] ^ M11[a1] ^ M13[a2] ^ M9[a3]);
                s[4 * c + 1] = (byte)(M9[a0] ^ M14[a1] ^ M11[a2] ^ M13[a3]);
                s[4 * c + 2] = (byte)(M13[a0] ^ M9[a1] ^ M14[a2] ^ M11[a3]);
                s[4 * c + 3] = (byte)(M11[a0] ^ M13[a1] ^ M9[a2] ^ M14[a3]);
            }
        }
        InvShiftHot(s, t);
        for (int i = 0; i < 16; i++) outb[i] = (byte)(InvS[s[i]] ^ rk[i]);
    }

    static byte[] FromHex(string hex) { byte[] b = new byte[hex.Length / 2]; for (int i = 0; i < b.Length; i++) b[i] = Convert.ToByte(hex.Substring(i * 2, 2), 16); return b; }
    static string ToHex(byte[] b) { var sb = new StringBuilder(); foreach (byte x in b) sb.Append(x.ToString("x2")); return sb.ToString(); }

    static List<int> Pids(string imageName) {
        var list = new List<int>();
        var psi = new System.Diagnostics.ProcessStartInfo("tasklist", "/FI \"IMAGENAME eq " + imageName + "\" /FO CSV /NH");
        psi.RedirectStandardOutput = true; psi.UseShellExecute = false;
        using (var p = System.Diagnostics.Process.Start(psi)) {
            string line;
            while ((line = p.StandardOutput.ReadLine()) != null) {
                var parts = line.Split(new char[] { ',' }, StringSplitOptions.RemoveEmptyEntries);
                if (parts.Length >= 2) { int pid; if (int.TryParse(parts[1].Trim('"'), out pid)) list.Add(pid); }
            }
        }
        return list;
    }

    static void Run(string[] args) {
        InitTables();
        byte[] rk = new byte[176]; byte[] s = new byte[16], t = new byte[16], o = new byte[16];
        ExpandKey(FromHex("000102030405060708090a0b0c0d0e0f"), 0, rk);
        DecryptHot(rk, FromHex("69c4e0d86a7b0430d8cdb78070b4c55a"), 0, s, t, o);
        string selftest = ToHex(o);
        Console.WriteLine("selftest " + (selftest == "00112233445566778899aabbccddeeff" ? "PASS" : "FAIL " + selftest));
        if (selftest != "00112233445566778899aabbccddeeff") return;
        int stride = int.Parse(args[1]); string mode = args[2];
        bool asciiFilter = false, watch = false, utf16 = false;
        var fileArgs = new List<string>();
        for (int i = 3; i < args.Length; i++) { if (args[i] == "ascii") asciiFilter = true; else if (args[i] == "utf16") utf16 = true; else if (args[i] == "watch") watch = true; else fileArgs.Add(args[i]); }
        var oracle = new List<byte[]>(); foreach (var fa in fileArgs) oracle.Add(ReadCt(fa));
        var pids = args[0] == "all" ? Pids("Weixin.exe") : (args[0].StartsWith("exe:") ? Pids(args[0].Substring(4)) : new List<int>(new int[] { int.Parse(args[0]) }));
        Console.WriteLine("pids=" + string.Join(",", pids.ConvertAll(x => x.ToString()).ToArray()) + " stride=" + stride + " mode=" + mode + " oracles=" + oracle.Count);
        byte[] ct1 = oracle[0]; byte[] outb = new byte[16];
        long scanned = 0, cands = 0;
        var sw = System.Diagnostics.Stopwatch.StartNew();
      while (true) {
        scanned = 0; cands = 0;
        foreach (int pid in pids) {
            IntPtr h = OpenProcess(0x0410, false, pid);
            if (h == IntPtr.Zero) { Console.WriteLine("open failed pid=" + pid); continue; }
            ulong addr = 0; long pscanned = 0;
            while (addr < 0x7fffffffffffUL) {
                MBI m; IntPtr q = VirtualQueryEx(h, new UIntPtr(addr), out m, new UIntPtr((uint)Marshal.SizeOf(typeof(MBI))));
                if (q == IntPtr.Zero) break;
                ulong baseA = m.BaseAddress.ToUInt64(); ulong size = m.RegionSize.ToUInt64(); ulong nxt = baseA + size;
                if (nxt <= addr) break;
                uint bp = m.Protect & 0xff; bool okp;
                if (mode == "rw") okp = bp == 4 || bp == 8 || bp == 0x40 || bp == 0x80;
                else if (mode == "ro") okp = bp == 1 || bp == 2 || bp == 8 || bp == 0x80;
                else okp = bp >= 1 && bp <= 0x80;
                if (m.State == 0x1000 && okp && (m.Protect & 0x100) == 0 && size > 0 && size <= 256UL * 1048576UL) {
                    const int CH = 8 * 1024 * 1024;
                    for (ulong off = 0; off < size; off += (ulong)CH) {
                        int want = (int)Math.Min((ulong)CH, size - off);
                        byte[] buf = new byte[want]; UIntPtr got;
                        if (!ReadProcessMemory(h, new UIntPtr(baseA + off), buf, new UIntPtr((uint)want), out got) || got.ToUInt64() < 16) continue;
                        int len = (int)got.ToUInt64(); pscanned += len; scanned += len;
                        int last = len - 16;
                        if (utf16) {
                            byte[] kb = new byte[16];
                            for (int par = 0; par < 2; par++) {
                                int run = 0;
                                for (int i = par; i + 1 < len; i += 2) {
                                    byte c = buf[i];
                                    bool al = buf[i + 1] == 0 && ((c >= (byte)'0' && c <= (byte)'9') || (c >= (byte)'A' && c <= (byte)'Z') || (c >= (byte)'a' && c <= (byte)'z') || c == (byte)',' || c == (byte)'.' || c == (byte)'_' || c == (byte)'-');
                                    if (al) { run++; } else { run = 0; continue; }
                                    if (run < 16) continue;
                                    int k = i - 30;
                                    for (int j = 0; j < 16; j++) kb[j] = buf[k + 2 * j];
                                    ExpandKey(kb, 0, rk); cands++;
                                    DecryptHot(rk, ct1, 0, s, t, outb);
                                    if (!Magic(outb)) continue;
                                    bool all = true;
                                    for (int oi = 1; oi < oracle.Count && all; oi++) { DecryptHot(rk, oracle[oi], 0, s, t, outb); if (!Magic(outb)) all = false; }
                                    if (all) {
                                        string hex = ToHex(kb, 0, 16);
                                        Console.WriteLine("FOUND16 " + hex + " pid=" + pid + " t=" + sw.Elapsed.TotalSeconds.ToString("0.0"));
                                        CloseHandle(h); return;
                                    }
                                }
                            }
                            continue;
                        }
                        if (asciiFilter && stride == 1) {
                            int run = 0;
                            for (int i = 0; i < len; i++) {
                                byte c = buf[i];
                                bool al = (c >= (byte)'0' && c <= (byte)'9') || (c >= (byte)'A' && c <= (byte)'Z') || (c >= (byte)'a' && c <= (byte)'z');
                                if (al) { run++; } else { run = 0; continue; }
                                if (run < 16) continue;
                                int k = i - 15;
                                ExpandKey(buf, k, rk); cands++;
                                DecryptHot(rk, ct1, 0, s, t, outb);
                                if (!Magic(outb)) continue;
                                bool all = true;
                                for (int oi = 1; oi < oracle.Count && all; oi++) { DecryptHot(rk, oracle[oi], 0, s, t, outb); if (!Magic(outb)) all = false; }
                                if (all) {
                                    string hex = ToHex(buf, k, 16);
                                    Console.WriteLine("FOUND " + hex + " pid=" + pid + " addr=0x" + (baseA + off + (ulong)k).ToString("x") + " t=" + sw.Elapsed.TotalSeconds.ToString("0.0") + "s");
                                    CloseHandle(h); return;
                                }
                            }
                            continue;
                        }
                        for (int i = 0; i <= last; i += stride) {
                            if (asciiFilter) { bool ok = true; for (int j = 0; j < 16; j++) { byte c = buf[i + j]; if (c < 0x21 || c > 0x7e) { ok = false; break; } } if (!ok) continue; }
                            if (buf[i] == 0 && buf[i + 1] == 0 && buf[i + 2] == 0 && buf[i + 3] == 0) continue;
                            ExpandKey(buf, i, rk); cands++;
                            DecryptHot(rk, ct1, 0, s, t, outb);
                            if (!Magic(outb)) continue;
                            bool all = true;
                            for (int oi = 1; oi < oracle.Count && all; oi++) { DecryptHot(rk, oracle[oi], 0, s, t, outb); if (!Magic(outb)) all = false; }
                            if (all) {
                                string hex = ToHex(buf, i, 16);
                                Console.WriteLine("FOUND " + hex + " pid=" + pid + " addr=0x" + (baseA + off + (ulong)i).ToString("x") + " scanned=" + (scanned / 1048576) + "MB t=" + sw.Elapsed.TotalSeconds.ToString("0") + "s");
                                CloseHandle(h); return;
                            }
                        }
                    }
                }
                addr = nxt;
            }
            CloseHandle(h);
            Console.WriteLine("pid=" + pid + " scanned=" + (pscanned / 1048576) + "MB total=" + (scanned / 1048576) + "MB cands=" + cands + " t=" + sw.Elapsed.TotalSeconds.ToString("0") + "s");
        }
        Console.WriteLine("NOT FOUND scanned=" + (scanned / 1048576) + "MB cands=" + cands + " t=" + sw.Elapsed.TotalSeconds.ToString("0") + "s");
        if (!watch) break;
        System.Threading.Thread.Sleep(300);
      }
    }
    static string ToHex(byte[] b, int off, int n) { var sb = new StringBuilder(); for (int i = 0; i < n; i++) sb.Append(b[off + i].ToString("x2")); return sb.ToString(); }
    static void Main(string[] args) { Run(args); }
}
