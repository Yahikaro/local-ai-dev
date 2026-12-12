using System;
using System.Collections.Generic;
using System.Text;
using System.Windows;
using System.Windows.Media;
using System.Windows.Media.Imaging;

namespace LocalAIDev.Core
{
    // Автономный генератор QR-кодов ISO/IEC 18004 (Byte mode, ECC Level L, версии 1..5, до 106 байт) без внешних пакетов.
    public static class QrCode
    {
        // Для ECC Level L (один блок): [version] => (totalCodewords, dataCodewords, alignCenterOrZero)
        private static readonly (int Total, int Data, int Align)[] Specs = new[]
        {
            (0, 0, 0),
            (26, 19, 0),    // v1: 21x21
            (44, 34, 18),   // v2: 25x25
            (70, 55, 22),   // v3: 29x29
            (100, 80, 26),  // v4: 33x33
            (134, 108, 30), // v5: 37x37
        };

        public static bool[,] Encode(string text)
        {
            var payload = Encoding.UTF8.GetBytes(text ?? "");
            int ver = 1;
            while (ver <= 5 && payload.Length + 3 > Specs[ver].Data) ver++;
            if (ver > 5) throw new ArgumentException("Строка слишком длинная для компактного QR-кода");

            var spec = Specs[ver];
            int ecLen = spec.Total - spec.Data;

            // Поток бит: Mode=0100 (4 бита), длина (8 бит для v1..9), байты, терминатор, выравнивание, паддинг EC/11
            var bits = new List<int>(spec.Data * 8);
            AddBits(bits, 0b0100, 4);
            AddBits(bits, payload.Length, 8);
            foreach (var b in payload) AddBits(bits, b, 8);
            int rem = spec.Data * 8 - bits.Count;
            AddBits(bits, 0, Math.Min(4, rem));
            while (bits.Count % 8 != 0) bits.Add(0);

            var data = new byte[spec.Data];
            for (int i = 0; i < bits.Count / 8; i++)
            {
                int v = 0;
                for (int b = 0; b < 8; b++) v = (v << 1) | bits[i * 8 + b];
                data[i] = (byte)v;
            }
            for (int i = bits.Count / 8, p = 0; i < spec.Data; i++, p ^= 1)
                data[i] = p == 0 ? (byte)0xEC : (byte)0x11;

            var ecc = ComputeReedSolomon(data, ecLen);
            var all = new byte[spec.Total];
            Buffer.BlockCopy(data, 0, all, 0, data.Length);
            Buffer.BlockCopy(ecc, 0, all, data.Length, ecc.Length);

            int size = 17 + 4 * ver;
            var mod = new bool[size, size];
            var isFunc = new bool[size, size];

            DrawFinder(mod, isFunc, 0, 0, size);
            DrawFinder(mod, isFunc, size - 7, 0, size);
            DrawFinder(mod, isFunc, 0, size - 7, size);

            for (int i = 8; i < size - 8; i++)
            {
                SetFunc(mod, isFunc, 6, i, i % 2 == 0);
                SetFunc(mod, isFunc, i, 6, i % 2 == 0);
            }

            if (spec.Align > 0)
            {
                int c = spec.Align;
                for (int dy = -2; dy <= 2; dy++)
                    for (int dx = -2; dx <= 2; dx++)
                        SetFunc(mod, isFunc, c + dx, c + dy, Math.Max(Math.Abs(dx), Math.Abs(dy)) != 1);
            }

            // Резервируем поля формата + тёмный модуль
            SetFunc(mod, isFunc, 8, 4 * ver + 9, true);
            for (int i = 0; i < 9; i++)
            {
                if (i != 6) { isFunc[8, i] = true; isFunc[i, 8] = true; }
            }
            for (int i = 0; i < 8; i++)
            {
                isFunc[size - 1 - i, 8] = true;
                isFunc[8, size - 1 - i] = true;
            }

            // Зигзаг данных справа налево парами колонок
            int bitIdx = 0, totalBits = all.Length * 8;
            for (int right = size - 1; right >= 1; right -= 2)
            {
                if (right == 6) right = 5;
                bool upward = ((size - 1 - right) / 2) % 2 == 0;
                for (int step = 0; step < size; step++)
                {
                    int y = upward ? size - 1 - step : step;
                    for (int j = 0; j < 2; j++)
                    {
                        int x = right - j;
                        if (isFunc[x, y]) continue;
                        bool dark = false;
                        if (bitIdx < totalBits)
                        {
                            dark = ((all[bitIdx >> 3] >> (7 - (bitIdx & 7))) & 1) != 0;
                            bitIdx++;
                        }
                        // Маска 0: (x + y) % 2 == 0
                        if ((x + y) % 2 == 0) dark = !dark;
                        mod[x, y] = dark;
                    }
                }
            }

            // Биты формата для ECC Level L (01) и маски 000 => data = 01_000 = 0x08
            DrawFormatBits(mod, size, 0b01000);
            return mod;
        }

        public static ImageSource RenderImage(string text, int scale = 6, int quietZone = 3)
        {
            var m = Encode(text);
            int n = m.GetLength(0);
            int total = (n + quietZone * 2) * scale;
            var pixels = new byte[total * total * 4];
            for (int i = 0; i < pixels.Length; i += 4)
            {
                pixels[i] = 255; pixels[i + 1] = 255; pixels[i + 2] = 255; pixels[i + 3] = 255;
            }
            for (int y = 0; y < n; y++)
            {
                for (int x = 0; x < n; x++)
                {
                    if (!m[x, y]) continue;
                    int px0 = (x + quietZone) * scale;
                    int py0 = (y + quietZone) * scale;
                    for (int dy = 0; dy < scale; dy++)
                    {
                        int row = ((py0 + dy) * total + px0) * 4;
                        for (int dx = 0; dx < scale; dx++)
                        {
                            int idx = row + dx * 4;
                            pixels[idx] = 20; pixels[idx + 1] = 21; pixels[idx + 2] = 23; pixels[idx + 3] = 255;
                        }
                    }
                }
            }
            var bmp = BitmapSource.Create(total, total, 96, 96, PixelFormats.Bgra32, null, pixels, total * 4);
            bmp.Freeze();
            return bmp;
        }

        private static void AddBits(List<int> list, int val, int len)
        {
            for (int i = len - 1; i >= 0; i--) list.Add((val >> i) & 1);
        }

        private static void SetFunc(bool[,] mod, bool[,] isFunc, int x, int y, bool dark)
        {
            mod[x, y] = dark;
            isFunc[x, y] = true;
        }

        private static void DrawFinder(bool[,] mod, bool[,] isFunc, int ox, int oy, int size)
        {
            for (int dy = -1; dy <= 7; dy++)
            {
                for (int dx = -1; dx <= 7; dx++)
                {
                    int x = ox + dx, y = oy + dy;
                    if (x < 0 || y < 0 || x >= size || y >= size) continue;
                    bool dark = dx >= 0 && dx <= 6 && dy >= 0 && dy <= 6 &&
                                (dx == 0 || dx == 6 || dy == 0 || dy == 6 || (dx >= 2 && dx <= 4 && dy >= 2 && dy <= 4));
                    SetFunc(mod, isFunc, x, y, dark);
                }
            }
        }

        private static void DrawFormatBits(bool[,] mod, int size, int data5)
        {
            int rem = data5 << 10;
            for (int i = 14; i >= 10; i--)
                if (((rem >> i) & 1) != 0) rem ^= (0x537 << (i - 10));
            int bits = ((data5 << 10) | rem) ^ 0x5412;
            bool Bit(int i) => ((bits >> i) & 1) != 0;

            for (int i = 0; i <= 5; i++) mod[8, i] = Bit(i);
            mod[8, 7] = Bit(6);
            mod[8, 8] = Bit(7);
            mod[7, 8] = Bit(8);
            for (int i = 9; i < 15; i++) mod[14 - i, 8] = Bit(i);

            for (int i = 0; i < 8; i++) mod[size - 1 - i, 8] = Bit(i);
            for (int i = 8; i < 15; i++) mod[8, size - 15 + i] = Bit(i);
        }

        private static byte[] ComputeReedSolomon(byte[] data, int degree)
        {
            var gen = new byte[degree];
            gen[degree - 1] = 1;
            int root = 1;
            for (int i = 0; i < degree; i++)
            {
                for (int j = 0; j < degree; j++)
                {
                    gen[j] = GfMul(gen[j], (byte)root);
                    if (j + 1 < degree) gen[j] ^= gen[j + 1];
                }
                root = GfMul((byte)root, 2);
            }

            var res = new byte[degree];
            foreach (var b in data)
            {
                byte factor = (byte)(b ^ res[0]);
                Array.Copy(res, 1, res, 0, degree - 1);
                res[degree - 1] = 0;
                for (int j = 0; j < degree; j++)
                    res[j] ^= GfMul(gen[j], factor);
            }
            return res;
        }

        private static byte GfMul(byte x, byte y)
        {
            int z = 0;
            for (int i = 7; i >= 0; i--)
            {
                z = (z << 1) ^ ((z >> 7) * 0x11D);
                z ^= ((y >> i) & 1) * x;
            }
            return (byte)z;
        }
    }
}
