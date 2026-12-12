using System;
using System.Collections.Generic;
using System.IO;
using System.Text.Json;
using System.Windows;
using System.Windows.Media;

namespace LocalAIDev.Core
{
    public sealed class ThemePalette
    {
        public string Key { get; init; } = "dark";
        public string Title { get; init; } = "Графит";
        public string Bg { get; init; } = "#17181A";
        public string Panel { get; init; } = "#1F2124";
        public string Panel2 { get; init; } = "#26292D";
        public string Hover { get; init; } = "#30343A";
        public string Line { get; init; } = "#373A40";
        public string Text { get; init; } = "#E7E4DC";
        public string Muted { get; init; } = "#A39F95";
        public string Accent { get; init; } = "#E0A93B";
        public string AccentInk { get; init; } = "#1B1608";
        public string Ok { get; init; } = "#92C383";
        public string Bad { get; init; } = "#EC8073";
        public string Warn { get; init; } = "#E0A93B";
    }

    public sealed class UiPrefs
    {
        public string Theme { get; set; } = "dark";
        public bool Collapsed { get; set; } = false;
        public string Mode { get; set; } = "chat";
        public bool TutorialSeen { get; set; } = false;
    }

    public static class ThemeManager
    {
        public static readonly IReadOnlyList<ThemePalette> Themes = new List<ThemePalette>
        {
            new ThemePalette { Key = "dark", Title = "Графит (стандартная)", Bg = "#17181A", Panel = "#1F2124", Panel2 = "#26292D", Hover = "#30343A", Line = "#373A40", Text = "#E7E4DC", Muted = "#A39F95", Accent = "#E0A93B", AccentInk = "#1B1608", Ok = "#92C383", Bad = "#EC8073", Warn = "#E0A93B" },
            new ThemePalette { Key = "light", Title = "Бумага", Bg = "#F4F2EE", Panel = "#FFFFFF", Panel2 = "#EBE8E1", Hover = "#E0DCD2", Line = "#D4D0C6", Text = "#1D1C19", Muted = "#6A665C", Accent = "#A8700A", AccentInk = "#FFFFFF", Ok = "#3F7D2E", Bad = "#B3372A", Warn = "#A8700A" },
            new ThemePalette { Key = "cyber-dark", Title = "Cyber, тёмная", Bg = "#09090A", Panel = "#101012", Panel2 = "#18181B", Hover = "#232329", Line = "#3B3B42", Text = "#ECECE8", Muted = "#A2A2AB", Accent = "#9A78FF", AccentInk = "#09090A", Ok = "#D7F542", Bad = "#FF7A6B", Warn = "#D7F542" },
            new ThemePalette { Key = "cyber-light", Title = "Cyber, светлая", Bg = "#ECECE8", Panel = "#F8F8F5", Panel2 = "#E4E4DF", Hover = "#D8D8D1", Line = "#C4C4BC", Text = "#0A0A0A", Muted = "#4B4B47", Accent = "#7B4DFF", AccentInk = "#FFFFFF", Ok = "#3F7D2E", Bad = "#B3372A", Warn = "#8A6D00" },
            new ThemePalette { Key = "plant", Title = "Plant", Bg = "#131814", Panel = "#1B221D", Panel2 = "#242D26", Hover = "#2D3830", Line = "#34403A", Text = "#E4ECE1", Muted = "#A6B6A4", Accent = "#8DB488", AccentInk = "#101A12", Ok = "#8DB488", Bad = "#E69A8A", Warn = "#D9A441" },
            new ThemePalette { Key = "helios", Title = "Helios", Bg = "#050405", Panel = "#120F12", Panel2 = "#1D191D", Hover = "#282228", Line = "#332D33", Text = "#EFE8EE", Muted = "#AA9DAB", Accent = "#C590BD", AccentInk = "#150C15", Ok = "#8FD6A0", Bad = "#F08A8A", Warn = "#E3B0DA" },
            new ThemePalette { Key = "retro-dark", Title = "Retro, тёмная", Bg = "#141A0F", Panel = "#1B2214", Panel2 = "#232B1A", Hover = "#2D3722", Line = "#4A5A34", Text = "#B9C98F", Muted = "#97A873", Accent = "#6F9BD1", AccentInk = "#0F150A", Ok = "#8FCF6A", Bad = "#D9806A", Warn = "#D9B45A" },
            new ThemePalette { Key = "retro-light", Title = "Retro, светлая", Bg = "#9AA383", Panel = "#A6AF8F", Panel2 = "#8F9877", Hover = "#838C6C", Line = "#5D6745", Text = "#1D2412", Muted = "#343C24", Accent = "#4F6F9C", AccentInk = "#E8EFDC", Ok = "#3F6B2F", Bad = "#8A4A3A", Warn = "#7A5D1D" },
        };

        public static string CurrentKey { get; private set; } = "dark";
        public static event Action<string>? ThemeChanged;

        private static string PrefsPath()
        {
            var dir = Environment.GetEnvironmentVariable("LAD_DATA");
            if (string.IsNullOrWhiteSpace(dir))
                dir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "LocalAIDev");
            Directory.CreateDirectory(dir);
            return Path.Combine(dir, "desktop-ui.json");
        }

        public static UiPrefs LoadPrefs()
        {
            try
            {
                var p = PrefsPath();
                if (File.Exists(p))
                    return JsonSerializer.Deserialize<UiPrefs>(File.ReadAllText(p)) ?? new UiPrefs();
            }
            catch { }
            return new UiPrefs();
        }

        public static void SavePrefs(UiPrefs prefs)
        {
            try
            {
                File.WriteAllText(PrefsPath(), JsonSerializer.Serialize(prefs, new JsonSerializerOptions { WriteIndented = true }));
            }
            catch { }
        }

        public static SolidColorBrush BrushFromHex(string hex)
        {
            var c = (Color)ColorConverter.ConvertFromString(hex);
            var b = new SolidColorBrush(c);
            b.Freeze();
            return b;
        }

        private static Color ShiftColor(Color c, double factor)
        {
            byte Clamp(double v) => (byte)Math.Max(0, Math.Min(255, Math.Round(v)));
            return Color.FromArgb(c.A, Clamp(c.R + (factor >= 0 ? (255 - c.R) * factor : c.R * factor)),
                                       Clamp(c.G + (factor >= 0 ? (255 - c.G) * factor : c.G * factor)),
                                       Clamp(c.B + (factor >= 0 ? (255 - c.B) * factor : c.B * factor)));
        }

        private static LinearGradientBrush GradBrush(string hexTop, string hexBottom, double angle = 90)
        {
            var c1 = (Color)ColorConverter.ConvertFromString(hexTop);
            var c2 = (Color)ColorConverter.ConvertFromString(hexBottom);
            var b = new LinearGradientBrush(c1, c2, angle);
            b.Freeze();
            return b;
        }

        private static LinearGradientBrush SubtleGradFromHex(string hex, double topShift, double bottomShift)
        {
            var baseCol = (Color)ColorConverter.ConvertFromString(hex);
            var b = new LinearGradientBrush(ShiftColor(baseCol, topShift), ShiftColor(baseCol, bottomShift), 90);
            b.Freeze();
            return b;
        }

        public static void Apply(string? key, ResourceDictionary? target = null)
        {
            ThemePalette pal = Themes[0];
            foreach (var t in Themes)
            {
                if (string.Equals(t.Key, key, StringComparison.OrdinalIgnoreCase))
                {
                    pal = t;
                    break;
                }
            }
            CurrentKey = pal.Key;
            var res = target ?? Application.Current?.Resources;
            if (res != null)
            {
                bool isLight = pal.Key.Contains("light", StringComparison.OrdinalIgnoreCase);
                res["BgBrush"] = BrushFromHex(pal.Bg);
                res["PanelBrush"] = BrushFromHex(pal.Panel);
                res["Panel2Brush"] = BrushFromHex(pal.Panel2);
                res["HoverBrush"] = BrushFromHex(pal.Hover);
                res["LineBrush"] = BrushFromHex(pal.Line);
                res["TextBrush"] = BrushFromHex(pal.Text);
                res["MutedBrush"] = BrushFromHex(pal.Muted);
                res["AccentBrush"] = BrushFromHex(pal.Accent);
                res["AccentInkBrush"] = BrushFromHex(pal.AccentInk);
                res["OkBrush"] = BrushFromHex(pal.Ok);
                res["BadBrush"] = BrushFromHex(pal.Bad);
                res["WarnBrush"] = BrushFromHex(pal.Warn);

                // Деликатные градиенты для объёма (без перебора)
                res["PanelGradBrush"] = SubtleGradFromHex(pal.Panel, isLight ? 0.0 : 0.028, isLight ? -0.025 : -0.02);
                res["SideGradBrush"] = GradBrush(pal.Panel, pal.Bg, 180);
                res["PrimaryGradBrush"] = SubtleGradFromHex(pal.Accent, 0.08, -0.07);
                res["BgGradBrush"] = SubtleGradFromHex(pal.Bg, 0.015, -0.02);
            }
            ThemeChanged?.Invoke(CurrentKey);
        }

        public static void ResetToDefault(ResourceDictionary? target = null) => Apply("dark", target);
    }
}
