using System;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;
using System.Windows.Shapes;

namespace LocalAIDev.Core
{
    public static class Icons
    {
        public const string Brand = "M 9,10 L 15,16 L 9,22 M 17,22 L 23,22";
        public const string Collapse = "M 4,5 L 20,5 C 21,5 21,5 21,6 L 21,18 C 21,19 21,19 20,19 L 4,19 C 3,19 3,19 3,18 L 3,6 C 3,5 3,5 4,5 Z M 9,5 L 9,19";
        public const string Chat = "M 5,5 L 19,5 A 2,2 0 0 1 21,7 L 21,14 A 2,2 0 0 1 19,16 L 12,16 L 7.5,19.5 L 7.5,16 L 5,16 A 2,2 0 0 1 3,14 L 3,7 A 2,2 0 0 1 5,5 Z M 8,9.5 L 16,9.5 M 8,12.5 L 13,12.5";
        public const string Code = "M 8.5,7.5 L 4,12 L 8.5,16.5 M 15.5,7.5 L 20,12 L 15.5,16.5 M 13.5,5.5 L 10.5,18.5";
        public const string Clock = "M 12,5 A 8,8 0 1 1 11.99,5 Z M 12,8.5 L 12,13 L 15,15 M 9,2.5 L 15,2.5";
        public const string Plus = "M 12,5 L 12,19 M 5,12 L 19,12";
        public const string Book = "M 4,5.5 A 2,2 0 0 1 6,3.5 L 19,3.5 L 19,20.5 L 6,20.5 A 2,2 0 0 1 4,18.5 Z M 4,18.5 A 2,2 0 0 1 6,16.5 L 19,16.5";
        public const string Spark = "M 12,3 L 14.2,9.8 L 21,12 L 14.2,14.2 L 12,21 L 9.8,14.2 L 3,12 L 9.8,9.8 Z";
        public const string Folder = "M 3,6.5 A 1.5,1.5 0 0 1 4.5,5 L 9.5,5 L 11.5,7.5 L 19.5,7.5 A 1.5,1.5 0 0 1 21,9 L 21,17.5 A 1.5,1.5 0 0 1 19.5,19 L 4.5,19 A 1.5,1.5 0 0 1 3,17.5 Z";
        public const string Queue = "M 4,7 L 20,7 M 4,12 L 20,12 M 4,17 L 14,17";
        public const string Memory = "M 6,4 L 18,4 A 2,2 0 0 1 20,6 L 20,18 A 2,2 0 0 1 18,20 L 6,20 A 2,2 0 0 1 4,18 L 4,6 A 2,2 0 0 1 6,4 Z M 8,9 L 16,9 M 8,13 L 16,13 M 8,17 L 12,17";
        public const string Shield = "M 12,3 L 19,6 L 19,11.5 C 19,16.2 15.9,19.6 12,21 C 8.1,19.6 5,16.2 5,11.5 L 5,6 Z";
        public const string Cpu = "M 7,7 L 17,7 L 17,17 L 7,17 Z M 9,3 L 9,7 M 15,3 L 15,7 M 9,17 L 9,21 M 15,17 L 15,21 M 3,9 L 7,9 M 3,15 L 7,15 M 17,9 L 21,9 M 17,15 L 21,15";
        public const string Palette = "M 12,3 A 9,9 0 1 0 12,21 C 13.5,21 14.5,20 14.5,18.5 C 14.5,17.8 14.2,17.2 14.2,16.6 C 14.2,15.7 15,15 16,15 L 17.5,15 A 3.5,3.5 0 0 0 21,11.5 C 21,6.8 17,3 12,3 Z M 8,10 A 1,1 0 1 1 7.99,10 M 12,7.5 A 1,1 0 1 1 11.99,7.5 M 16,10 A 1,1 0 1 1 15.99,10";
        public const string Settings = "M 12,9 A 3,3 0 1 1 11.99,9 Z M 12,3 L 12,5.5 M 12,18.5 L 12,21 M 3,12 L 5.5,12 M 18.5,12 L 21,12 M 5.6,5.6 L 7.4,7.4 M 16.6,16.6 L 18.4,18.4 M 5.6,18.4 L 7.4,16.6 M 16.6,7.4 L 18.4,5.6";
        public const string Clip = "M 20.5,11.5 L 12.3,19.7 A 5.2,5.2 0 0 1 4.9,12.3 L 13.2,4 A 3.5,3.5 0 0 1 18.1,9 L 9.9,17.2 A 1.7,1.7 0 0 1 7.5,14.8 L 15,7.3";
        public const string Trash = "M 4,7 L 20,7 M 9,7 L 9,4 L 15,4 L 15,7 M 6.5,7 L 7.5,20 L 16.5,20 L 17.5,7";
        public const string Help = "M 12,21 A 9,9 0 1 1 12,3 A 9,9 0 0 1 12,21 Z M 9.5,9.5 A 2.5,2.5 0 1 1 12,12 L 12,14 M 12,17 L 12,17.2";
        public const string Eye = "M 2,12 C 4.8,7.2 8.2,5 12,5 C 15.8,5 19.2,7.2 22,12 C 19.2,16.8 15.8,19 12,19 C 8.2,19 4.8,16.8 2,12 Z M 12,9 A 3,3 0 1 1 11.99,9 Z";
    }

    public static class UiKit
    {
        public static readonly FontFamily SansFont = new FontFamily("Segoe UI Variable Text, Segoe UI, Arial");
        public static readonly FontFamily MonoFont = new FontFamily("Cascadia Mono, Consolas, Courier New");

        public static Path Icon(string pathData, double size = 18, string brushKey = "TextBrush", double stroke = 1.8)
        {
            var p = new Path
            {
                Data = Geometry.Parse(pathData),
                Width = size,
                Height = size,
                Stretch = Stretch.Uniform,
                StrokeThickness = stroke,
                StrokeStartLineCap = PenLineCap.Round,
                StrokeEndLineCap = PenLineCap.Round,
                StrokeLineJoin = PenLineJoin.Round,
                VerticalAlignment = VerticalAlignment.Center,
                HorizontalAlignment = HorizontalAlignment.Center,
            };
            p.SetResourceReference(Shape.StrokeProperty, brushKey);
            return p;
        }

        public static Border Card(UIElement child, Thickness? pad = null, Thickness? margin = null)
        {
            var b = new Border
            {
                CornerRadius = new CornerRadius(10),
                BorderThickness = new Thickness(1),
                Padding = pad ?? new Thickness(14, 12, 14, 12),
                Margin = margin ?? new Thickness(0, 0, 0, 12),
                Child = child,
                Effect = new System.Windows.Media.Effects.DropShadowEffect
                {
                    BlurRadius = 12,
                    ShadowDepth = 2,
                    Opacity = 0.16,
                    Direction = 270,
                    Color = Colors.Black,
                },
            };
            b.SetResourceReference(Border.BackgroundProperty, "PanelGradBrush");
            b.SetResourceReference(Border.BorderBrushProperty, "LineBrush");
            return b;
        }

        public static TextBlock Title(string text, double size = 19)
        {
            var t = new TextBlock
            {
                Text = text,
                FontSize = size,
                FontWeight = FontWeights.SemiBold,
                Margin = new Thickness(0, 0, 0, 4),
                TextWrapping = TextWrapping.Wrap,
            };
            t.SetResourceReference(TextBlock.ForegroundProperty, "TextBrush");
            return t;
        }

        public static TextBlock SectionTitle(string text)
        {
            var t = new TextBlock
            {
                Text = text,
                FontSize = 15,
                FontWeight = FontWeights.SemiBold,
                Margin = new Thickness(0, 6, 0, 8),
                TextWrapping = TextWrapping.Wrap,
            };
            t.SetResourceReference(TextBlock.ForegroundProperty, "TextBrush");
            return t;
        }

        public static TextBlock Muted(string text, double size = 12.5)
        {
            var t = new TextBlock
            {
                Text = text,
                FontSize = size,
                TextWrapping = TextWrapping.Wrap,
            };
            t.SetResourceReference(TextBlock.ForegroundProperty, "MutedBrush");
            return t;
        }

        public static TextBlock Label(string text)
        {
            var t = new TextBlock
            {
                Text = text,
                FontSize = 12,
                Margin = new Thickness(0, 8, 0, 3),
            };
            t.SetResourceReference(TextBlock.ForegroundProperty, "MutedBrush");
            return t;
        }

        public static TextBox SelectableText(string text, bool mono = false)
        {
            var tb = new TextBox
            {
                Text = text,
                IsReadOnly = true,
                BorderThickness = new Thickness(0),
                Background = Brushes.Transparent,
                TextWrapping = TextWrapping.Wrap,
                FontFamily = mono ? MonoFont : SansFont,
                FontSize = mono ? 12.5 : 13.8,
                Padding = new Thickness(0),
            };
            tb.SetResourceReference(Control.ForegroundProperty, "TextBrush");
            return tb;
        }

        public static TextBox InputBox(string initial = "", bool multiline = false, bool mono = false, double minHeight = 34)
        {
            var tb = new TextBox
            {
                Text = initial,
                AcceptsReturn = multiline,
                TextWrapping = multiline ? TextWrapping.Wrap : TextWrapping.NoWrap,
                VerticalScrollBarVisibility = multiline ? ScrollBarVisibility.Auto : ScrollBarVisibility.Hidden,
                MinHeight = minHeight,
                Padding = new Thickness(9, 6, 9, 6),
                FontFamily = mono ? MonoFont : SansFont,
                FontSize = mono ? 12.5 : 13.5,
                BorderThickness = new Thickness(1),
            };
            tb.SetResourceReference(Control.BackgroundProperty, "BgBrush");
            tb.SetResourceReference(Control.ForegroundProperty, "TextBrush");
            tb.SetResourceReference(Control.BorderBrushProperty, "LineBrush");
            tb.SetResourceReference(System.Windows.Controls.Primitives.TextBoxBase.CaretBrushProperty, "AccentBrush");
            return tb;
        }

        public static ComboBox Combo()
        {
            var cb = new ComboBox
            {
                MinHeight = 32,
                Padding = new Thickness(8, 4, 8, 4),
                FontSize = 13,
            };
            return cb;
        }

        public static Button ActionButton(string text, string kind = "default", string? iconPath = null)
        {
            object content;
            if (iconPath != null)
            {
                var sp = new StackPanel { Orientation = Orientation.Horizontal, VerticalAlignment = VerticalAlignment.Center };
                var ic = Icon(iconPath, 15, kind == "primary" ? "AccentInkBrush" : kind == "danger" ? "BadBrush" : "TextBrush");
                ic.Margin = string.IsNullOrEmpty(text) ? new Thickness(0) : new Thickness(0, 0, 7, 0);
                sp.Children.Add(ic);
                if (!string.IsNullOrEmpty(text))
                    sp.Children.Add(new TextBlock { Text = text, VerticalAlignment = VerticalAlignment.Center });
                content = sp;
            }
            else content = text;

            var btn = new Button
            {
                Content = content,
                Padding = new Thickness(12, 6, 12, 6),
                Cursor = Cursors.Hand,
                FontWeight = kind == "primary" ? FontWeights.SemiBold : FontWeights.Normal,
            };
            btn.SetResourceReference(FrameworkElement.StyleProperty,
                kind == "primary" ? "PrimaryBtnStyle" : kind == "danger" ? "DangerBtnStyle" : "FlatBtnStyle");
            return btn;
        }

        public static Button SmallButton(string text, string kind = "default")
        {
            var b = ActionButton(text, kind);
            b.Padding = new Thickness(8, 3, 8, 3);
            b.FontSize = 12;
            return b;
        }

        public static Border Badge(string text, string brushKey = "MutedBrush")
        {
            var b = new Border
            {
                CornerRadius = new CornerRadius(999),
                BorderThickness = new Thickness(1),
                Padding = new Thickness(8, 1, 8, 1),
                Margin = new Thickness(4, 0, 0, 0),
                VerticalAlignment = VerticalAlignment.Center,
            };
            b.SetResourceReference(Border.BorderBrushProperty, brushKey);
            var t = new TextBlock { Text = text, FontSize = 11.5 };
            t.SetResourceReference(TextBlock.ForegroundProperty, brushKey);
            b.Child = t;
            return b;
        }

        public static FrameworkElement Meter(string title, string detail, double percent)
        {
            var pct = Math.Max(0, Math.Min(100, double.IsNaN(percent) ? 0 : percent));
            string barKey = pct > 90 ? "BadBrush" : pct > 75 ? "WarnBrush" : "OkBrush";

            var sp = new StackPanel { Margin = new Thickness(0, 0, 0, 10) };
            var head = new DockPanel();
            var right = Muted(detail, 12);
            DockPanel.SetDock(right, Dock.Right);
            head.Children.Add(right);
            head.Children.Add(new TextBlock { Text = title, FontSize = 13 });

            var track = new Border { Height = 6, CornerRadius = new CornerRadius(3), Margin = new Thickness(0, 4, 0, 0) };
            track.SetResourceReference(Border.BackgroundProperty, "Panel2Brush");
            var grid = new Grid();
            grid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(Math.Max(0.5, pct), GridUnitType.Star) });
            grid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(Math.Max(0.5, 100 - pct), GridUnitType.Star) });
            var fill = new Border { CornerRadius = new CornerRadius(3) };
            fill.SetResourceReference(Border.BackgroundProperty, barKey);
            Grid.SetColumn(fill, 0);
            grid.Children.Add(fill);
            track.Child = grid;

            sp.Children.Add(head);
            sp.Children.Add(track);
            return sp;
        }
    }
}
