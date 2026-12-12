using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.RegularExpressions;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;

namespace LocalAIDev.Core
{
    public static class MarkdownRenderer
    {
        private static readonly FontFamily MonoFont = new FontFamily("Cascadia Mono, Consolas, Courier New");

        public static FrameworkElement Render(string? markdown)
        {
            var root = new StackPanel();
            var text = (markdown ?? "").Replace("\r\n", "\n");
            var parts = text.Split("```");

            for (int i = 0; i < parts.Length; i++)
            {
                if (i % 2 == 1)
                {
                    root.Children.Add(BuildCodeBlock(parts[i]));
                }
                else
                {
                    foreach (var el in ParseProse(parts[i]))
                        root.Children.Add(el);
                }
            }
            return root;
        }

        private static FrameworkElement BuildCodeBlock(string raw)
        {
            string lang = "код";
            string code = raw;
            int nl = raw.IndexOf('\n');
            if (nl >= 0)
            {
                var first = raw.Substring(0, nl).Trim();
                if (first.Length > 0 && first.Length <= 24 && !first.Contains(' '))
                {
                    lang = first;
                    code = raw.Substring(nl + 1);
                }
                else if (first.Length == 0)
                {
                    code = raw.Substring(nl + 1);
                }
            }
            code = code.TrimEnd('\n');

            var outer = new Border
            {
                CornerRadius = new CornerRadius(8),
                BorderThickness = new Thickness(1),
                Margin = new Thickness(0, 6, 0, 6),
            };
            outer.SetResourceReference(Border.BackgroundProperty, "BgBrush");
            outer.SetResourceReference(Border.BorderBrushProperty, "LineBrush");

            var stack = new StackPanel();
            var head = new DockPanel { Margin = new Thickness(10, 5, 8, 5) };
            var lbl = new TextBlock
            {
                Text = lang,
                FontFamily = MonoFont,
                FontSize = 11.5,
                VerticalAlignment = VerticalAlignment.Center,
            };
            lbl.SetResourceReference(TextBlock.ForegroundProperty, "MutedBrush");

            var copyBtn = UiKit.SmallButton("Копировать");
            copyBtn.Padding = new Thickness(8, 2, 8, 2);
            copyBtn.Click += (_, _) =>
            {
                try
                {
                    Clipboard.SetText(code);
                    copyBtn.Content = "Скопировано";
                }
                catch { }
            };
            DockPanel.SetDock(copyBtn, Dock.Right);
            head.Children.Add(copyBtn);
            head.Children.Add(lbl);

            var sep = new Border { Height = 1 };
            sep.SetResourceReference(Border.BackgroundProperty, "LineBrush");

            var tb = UiKit.SelectableText(code, mono: true);
            tb.Padding = new Thickness(10, 8, 10, 8);
            tb.TextWrapping = TextWrapping.Wrap;

            stack.Children.Add(head);
            stack.Children.Add(sep);
            stack.Children.Add(tb);
            outer.Child = stack;
            return outer;
        }

        private static IEnumerable<FrameworkElement> ParseProse(string chunk)
        {
            var paras = Regex.Split(chunk, @"\n{2,}");
            foreach (var p in paras)
            {
                var lines = p.Split('\n').Where(l => !string.IsNullOrWhiteSpace(l)).ToArray();
                if (lines.Length == 0) continue;

                // Таблица Markdown
                if (lines.Length >= 2 && lines.All(l => l.Trim().StartsWith("|") && l.Trim().EndsWith("|")))
                {
                    yield return BuildTable(lines);
                    continue;
                }

                var buf = new List<string>();
                FrameworkElement FlushBuf()
                {
                    var joined = CleanInline(string.Join("\n", buf));
                    buf.Clear();
                    var t = UiKit.SelectableText(joined);
                    t.Margin = new Thickness(0, 2, 0, 4);
                    return t;
                }

                foreach (var line in lines)
                {
                    var hm = Regex.Match(line, @"^(#{1,4})\s+(.*)$");
                    if (hm.Success)
                    {
                        if (buf.Count > 0) yield return FlushBuf();
                        var h = UiKit.SelectableText(CleanInline(hm.Groups[2].Value));
                        h.FontWeight = FontWeights.SemiBold;
                        h.FontSize = hm.Groups[1].Value.Length == 1 ? 17 : hm.Groups[1].Value.Length == 2 ? 15.5 : 14.5;
                        h.Margin = new Thickness(0, 8, 0, 3);
                        yield return h;
                        continue;
                    }
                    if (line.TrimStart().StartsWith(">"))
                    {
                        if (buf.Count > 0) yield return FlushBuf();
                        var qBorder = new Border
                        {
                            BorderThickness = new Thickness(3, 0, 0, 0),
                            Padding = new Thickness(10, 2, 4, 2),
                            Margin = new Thickness(0, 4, 0, 4),
                        };
                        qBorder.SetResourceReference(Border.BorderBrushProperty, "AccentBrush");
                        var qt = UiKit.SelectableText(CleanInline(line.TrimStart().TrimStart('>').Trim()));
                        qt.SetResourceReference(TextBox.ForegroundProperty, "MutedBrush");
                        qBorder.Child = qt;
                        yield return qBorder;
                        continue;
                    }
                    var lm = Regex.Match(line, @"^\s*([-*]|\d+[.)])\s+(.*)$");
                    if (lm.Success)
                    {
                        var marker = char.IsDigit(lm.Groups[1].Value[0]) ? lm.Groups[1].Value : "•";
                        buf.Add($"{marker}  {lm.Groups[2].Value}");
                        continue;
                    }
                    buf.Add(line);
                }
                if (buf.Count > 0) yield return FlushBuf();
            }
        }

        private static FrameworkElement BuildTable(string[] lines)
        {
            static string[] Cells(string row) =>
                row.Trim().Trim('|').Split('|').Select(c => CleanInline(c.Trim())).ToArray();

            var head = Cells(lines[0]);
            bool hasSep = lines.Length > 1 && Regex.IsMatch(lines[1], @"^\s*\|[\s:|-]+\|\s*$");
            var body = lines.Skip(hasSep ? 2 : 1).Select(Cells).ToList();
            int cols = Math.Max(1, head.Length);

            var grid = new Grid();
            for (int c = 0; c < cols; c++)
                grid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });

            void AddRow(string[] cells, int rIdx, bool isHeader)
            {
                grid.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
                for (int c = 0; c < cols; c++)
                {
                    var cellBorder = new Border
                    {
                        BorderThickness = new Thickness(0, rIdx == 0 ? 0 : 1, c == cols - 1 ? 0 : 1, 0),
                        Padding = new Thickness(8, 6, 8, 6),
                    };
                    cellBorder.SetResourceReference(Border.BorderBrushProperty, "LineBrush");
                    if (isHeader) cellBorder.SetResourceReference(Border.BackgroundProperty, "Panel2Brush");

                    var txt = UiKit.SelectableText(c < cells.Length ? cells[c] : "");
                    if (isHeader)
                    {
                        txt.FontWeight = FontWeights.SemiBold;
                        txt.SetResourceReference(TextBox.ForegroundProperty, "MutedBrush");
                    }
                    cellBorder.Child = txt;
                    Grid.SetRow(cellBorder, rIdx);
                    Grid.SetColumn(cellBorder, c);
                    grid.Children.Add(cellBorder);
                }
            }

            AddRow(head, 0, true);
            for (int r = 0; r < body.Count; r++) AddRow(body[r], r + 1, false);

            var wrap = new Border
            {
                CornerRadius = new CornerRadius(8),
                BorderThickness = new Thickness(1),
                Margin = new Thickness(0, 6, 0, 6),
                Child = grid,
            };
            wrap.SetResourceReference(Border.BorderBrushProperty, "LineBrush");
            return wrap;
        }

        private static string CleanInline(string s)
        {
            var r = Regex.Replace(s, @"\*\*([^*]+)\*\*", "$1");
            r = Regex.Replace(r, @"`([^`]+)`", "«$1»");
            r = Regex.Replace(r, @"\[([^\]]+)\]\((https?://[^\s)]+)\)", "$1 ($2)");
            return r;
        }
    }
}
