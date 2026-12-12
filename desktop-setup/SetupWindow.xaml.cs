using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;
using System.Windows.Shapes;
using Forms = System.Windows.Forms;
using IOPath = System.IO.Path;

namespace LocalAIDevSetup
{
    public partial class SetupWindow : Window
    {
        private readonly string _sourceRoot;
        private int _step;
        private bool _installing;
        private bool _done;

        private string _installDir;
        private bool _optDesktopShortcut = true;
        private bool _optStartMenuShortcut = true;
        private bool _optInstallNode = true;
        private bool _optInstallOllama = true;
        private bool _optInstallGit = true;
        private bool _optOllamaTuning = true;
        private bool _optLaunchAfter = true;

        private bool _hasNode;
        private string _nodeVer = "";
        private bool _hasOllama;
        private bool _hasGit;
        private bool _hasWinget;

        private ProgressBar? _progBar;
        private TextBlock? _progLabel;
        private TextBox? _logBox;

        private static readonly string[] StepTitles = { "Приветствие", "Параметры", "Установка", "Готово" };

        public SetupWindow()
        {
            InitializeComponent();
            _sourceRoot = ResolveSourceRoot();
            _installDir = IOPath.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs", "LocalAIDev");
            DetectEnvironment();
            RenderStep();
        }

        private static string ResolveSourceRoot()
        {
            var baseDir = AppContext.BaseDirectory.TrimEnd(IOPath.DirectorySeparatorChar);
            if (File.Exists(IOPath.Combine(baseDir, "package.json"))) return baseDir;
            var parent = Directory.GetParent(baseDir)?.FullName;
            if (!string.IsNullOrEmpty(parent) && File.Exists(IOPath.Combine(parent, "package.json"))) return parent;
            return baseDir;
        }

        private void DetectEnvironment()
        {
            _hasWinget = CommandExists("winget");
            _hasOllama = CommandExists("ollama");
            _hasGit = CommandExists("git");
            _nodeVer = RunCapture("node", "-v");
            _hasNode = CheckNodeVersion(_nodeVer);
            _optInstallNode = !_hasNode;
            _optInstallOllama = !_hasOllama;
            _optInstallGit = !_hasGit;
        }

        private static bool CheckNodeVersion(string v)
        {
            if (string.IsNullOrWhiteSpace(v)) return false;
            var parts = v.Trim().TrimStart('v').Split('.');
            if (parts.Length < 2) return false;
            if (!int.TryParse(parts[0], out int maj) || !int.TryParse(parts[1], out int min)) return false;
            return maj > 22 || (maj == 22 && min >= 13);
        }

        private static bool CommandExists(string cmd)
        {
            try
            {
                var p = Process.Start(new ProcessStartInfo("where.exe", cmd)
                {
                    CreateNoWindow = true, UseShellExecute = false, RedirectStandardOutput = true, RedirectStandardError = true
                });
                p?.WaitForExit(3000);
                return p != null && p.ExitCode == 0;
            }
            catch { return false; }
        }

        private static string RunCapture(string file, string args)
        {
            try
            {
                var p = Process.Start(new ProcessStartInfo(file, args)
                {
                    CreateNoWindow = true, UseShellExecute = false, RedirectStandardOutput = true, RedirectStandardError = true
                });
                if (p == null) return "";
                string o = p.StandardOutput.ReadToEnd().Trim();
                p.WaitForExit(3000);
                return p.ExitCode == 0 ? o : "";
            }
            catch { return ""; }
        }

        private void RenderStep()
        {
            StepsNav.Children.Clear();
            for (int i = 0; i < StepTitles.Length; i++)
            {
                bool active = i == _step;
                bool passed = i < _step || (_step == 3 && i == 3 && _done);
                var row = new StackPanel { Orientation = Orientation.Horizontal, Margin = new Thickness(0, 0, 0, 12) };
                var dot = new Ellipse
                {
                    Width = 9, Height = 9, Margin = new Thickness(0, 0, 10, 0), VerticalAlignment = VerticalAlignment.Center,
                    Fill = new SolidColorBrush((Color)ColorConverter.ConvertFromString(active ? "#E0A93B" : passed ? "#92C383" : "#373A40")),
                };
                row.Children.Add(dot);
                row.Children.Add(new TextBlock
                {
                    Text = $"{i + 1}. {StepTitles[i]}",
                    FontSize = 13,
                    FontWeight = active ? FontWeights.SemiBold : FontWeights.Normal,
                    Foreground = new SolidColorBrush((Color)ColorConverter.ConvertFromString(active ? "#E7E4DC" : passed ? "#92C383" : "#A39F95")),
                });
                StepsNav.Children.Add(row);
            }

            BtnBack.Visibility = _step == 1 ? Visibility.Visible : Visibility.Collapsed;
            BtnCancel.IsEnabled = !_installing;
            BtnBack.IsEnabled = !_installing;
            BtnNext.IsEnabled = !_installing;

            if (_step == 0) { BtnNext.Content = "Далее"; StepHost.Content = BuildWelcomeView(); }
            else if (_step == 1) { BtnNext.Content = "Установить"; StepHost.Content = BuildOptionsView(); }
            else if (_step == 2) { BtnNext.Content = "Установка..."; StepHost.Content = BuildProgressView(); }
            else { BtnNext.Content = "Готово"; BtnCancel.Visibility = Visibility.Collapsed; StepHost.Content = BuildFinishView(); }
        }

        private UIElement BuildWelcomeView()
        {
            var sp = new StackPanel();
            sp.Children.Add(TitleText("Мастер установки Local AI Dev"));
            sp.Children.Add(MutedText("Локальная среда для работы с моделями Ollama: Чат, автономный Код, базы знаний и мобильный доступ по LAN.\nВсё работает на вашем ПК — бесплатно, без облака и подписок."));

            var box = Card();
            var bsp = new StackPanel();
            bsp.Children.Add(new TextBlock { Text = "Состояние системы", FontSize = 13.5, FontWeight = FontWeights.SemiBold, Margin = new Thickness(0, 0, 0, 10) });
            bsp.Children.Add(StatusRow("Node.js 22.13+", _hasNode ? $"Установлен ({_nodeVer})" : "Не найден (будет установлен)", _hasNode));
            bsp.Children.Add(StatusRow("Ollama", _hasOllama ? "Установлена" : "Не найдена (будет установлена)", _hasOllama));
            bsp.Children.Add(StatusRow("Git (для контрольных точек)", _hasGit ? "Установлен" : "Не найден (рекомендуется)", _hasGit));
            bsp.Children.Add(StatusRow("Пакетный менеджер winget", _hasWinget ? "Доступен" : "Не найден (только копирование файлов)", _hasWinget));
            box.Child = bsp;
            sp.Children.Add(box);
            return sp;
        }

        private UIElement BuildOptionsView()
        {
            var sp = new StackPanel();
            sp.Children.Add(TitleText("Папка и параметры установки"));
            sp.Children.Add(MutedText("Выберите каталог назначения и нужные дополнительные параметры."));

            sp.Children.Add(new TextBlock { Text = "Папка установки:", FontSize = 12.5, Foreground = Brush("#A39F95"), Margin = new Thickness(0, 4, 0, 6) });
            var dirRow = new Grid { Margin = new Thickness(0, 0, 0, 14) };
            dirRow.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
            dirRow.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });

            var dirBox = new TextBox
            {
                Text = _installDir,
                Background = Brush("#26292D"), Foreground = Brush("#E7E4DC"), BorderBrush = Brush("#373A40"),
                BorderThickness = new Thickness(1), Padding = new Thickness(10, 7, 10, 7), FontSize = 12.5,
            };
            dirBox.TextChanged += (_, _) => _installDir = dirBox.Text.Trim();
            Grid.SetColumn(dirBox, 0);
            dirRow.Children.Add(dirBox);

            var browseBtn = new Button
            {
                Content = "Обзор...", Padding = new Thickness(14, 7, 14, 7), Margin = new Thickness(8, 0, 0, 0),
                Background = Brush("#26292D"), Foreground = Brush("#E7E4DC"), BorderBrush = Brush("#373A40"), Cursor = Cursors.Hand,
            };
            browseBtn.Click += (_, _) =>
            {
                using var dlg = new Forms.FolderBrowserDialog { SelectedPath = _installDir, Description = "Выберите папку для Local AI Dev" };
                if (dlg.ShowDialog() == Forms.DialogResult.OK)
                {
                    _installDir = dlg.SelectedPath;
                    dirBox.Text = _installDir;
                }
            };
            Grid.SetColumn(browseBtn, 1);
            dirRow.Children.Add(browseBtn);
            sp.Children.Add(dirRow);

            var box = Card();
            var csp = new StackPanel();
            csp.Children.Add(OptionCheck("Создать ярлык на Рабочем столе", _optDesktopShortcut, v => _optDesktopShortcut = v));
            csp.Children.Add(OptionCheck("Добавить ярлык в меню «Пуск»", _optStartMenuShortcut, v => _optStartMenuShortcut = v));
            csp.Children.Add(OptionCheck("Включить оптимизацию памяти Ollama (Flash Attention + q8_0 кэш)", _optOllamaTuning, v => _optOllamaTuning = v));
            if (!_hasNode) csp.Children.Add(OptionCheck("Установить Node.js LTS (обязательно для ядра)", _optInstallNode, v => _optInstallNode = v));
            if (!_hasOllama) csp.Children.Add(OptionCheck("Установить Ollama (локальный движок моделей)", _optInstallOllama, v => _optInstallOllama = v));
            if (!_hasGit) csp.Children.Add(OptionCheck("Установить Git (контрольные точки в режиме Код)", _optInstallGit, v => _optInstallGit = v));
            box.Child = csp;
            sp.Children.Add(box);
            return sp;
        }

        private UIElement BuildProgressView()
        {
            var sp = new StackPanel();
            sp.Children.Add(TitleText("Выполняется установка..."));
            _progLabel = MutedText("Подготовка файлов...");
            sp.Children.Add(_progLabel);

            _progBar = new ProgressBar
            {
                Height = 10, Minimum = 0, Maximum = 100, Value = 5,
                Background = Brush("#26292D"), Foreground = Brush("#E0A93B"), BorderBrush = Brush("#373A40"),
                Margin = new Thickness(0, 4, 0, 14),
            };
            sp.Children.Add(_progBar);

            _logBox = new TextBox
            {
                Height = 220, IsReadOnly = true, VerticalScrollBarVisibility = ScrollBarVisibility.Auto,
                TextWrapping = TextWrapping.Wrap, FontFamily = new FontFamily("Cascadia Mono, Consolas"), FontSize = 11.5,
                Background = Brush("#121315"), Foreground = Brush("#A39F95"), BorderBrush = Brush("#373A40"), Padding = new Thickness(10),
            };
            sp.Children.Add(_logBox);
            return sp;
        }

        private UIElement BuildFinishView()
        {
            var sp = new StackPanel();
            sp.Children.Add(TitleText("Установка завершена"));
            sp.Children.Add(MutedText($"Local AI Dev готов к работе в папке:\n{_installDir}"));

            var box = Card();
            var bsp = new StackPanel();
            bsp.Children.Add(new TextBlock
            {
                Text = "При первом запуске откроется короткое обучение, где за минуту показаны основные возможности. Его можно пропустить в любой момент.",
                TextWrapping = TextWrapping.Wrap, FontSize = 13, Foreground = Brush("#E7E4DC"), Margin = new Thickness(0, 0, 0, 12),
            });
            bsp.Children.Add(OptionCheck("Запустить Local AI Dev сейчас", _optLaunchAfter, v => _optLaunchAfter = v));
            box.Child = bsp;
            sp.Children.Add(box);
            return sp;
        }

        private async void Next_Click(object sender, RoutedEventArgs e)
        {
            if (_step == 0) { _step = 1; RenderStep(); return; }
            if (_step == 1)
            {
                if (string.IsNullOrWhiteSpace(_installDir)) return;
                _step = 2;
                _installing = true;
                RenderStep();
                await RunInstallAsync();
                return;
            }
            if (_step == 3)
            {
                if (_optLaunchAfter)
                {
                    var exe = IOPath.Combine(_installDir, "app", "LocalAIDev.exe");
                    if (File.Exists(exe))
                        Process.Start(new ProcessStartInfo(exe) { WorkingDirectory = _installDir, UseShellExecute = true });
                }
                Close();
            }
        }

        private void Back_Click(object sender, RoutedEventArgs e)
        {
            if (_step > 0 && !_installing) { _step--; RenderStep(); }
        }

        private void Close_Click(object sender, RoutedEventArgs e)
        {
            if (!_installing) Close();
        }

        private void Log(string line, int? progress = null)
        {
            Dispatcher.Invoke(() =>
            {
                if (_progLabel != null) _progLabel.Text = line;
                if (_progBar != null && progress.HasValue) _progBar.Value = progress.Value;
                if (_logBox != null)
                {
                    _logBox.AppendText(line + Environment.NewLine);
                    _logBox.ScrollToEnd();
                }
            });
        }

        private async Task RunInstallAsync()
        {
            try
            {
                await Task.Run(() =>
                {
                    Log("Подготовка папки назначения...", 10);
                    Directory.CreateDirectory(_installDir);

                    string srcNorm = IOPath.GetFullPath(_sourceRoot).TrimEnd(IOPath.DirectorySeparatorChar);
                    string dstNorm = IOPath.GetFullPath(_installDir).TrimEnd(IOPath.DirectorySeparatorChar);
                    if (File.Exists(IOPath.Combine(srcNorm, "package.json")))
                    {
                        if (!string.Equals(srcNorm, dstNorm, StringComparison.OrdinalIgnoreCase))
                        {
                            Log("Копирование файлов приложения...", 25);
                            foreach (var dir in new[] { "app", "src", "public" })
                            {
                                var from = IOPath.Combine(srcNorm, dir);
                                if (Directory.Exists(from)) CopyDir(from, IOPath.Combine(dstNorm, dir));
                            }
                            foreach (var file in new[] { "package.json", "LICENSE", "README.md", "launch.vbs", "start.cmd" })
                            {
                                var from = IOPath.Combine(srcNorm, file);
                                if (File.Exists(from)) File.Copy(from, IOPath.Combine(dstNorm, file), true);
                            }
                        }
                        else
                        {
                            Log("Файлы уже находятся в целевой папке.", 30);
                        }
                    }
                    else
                    {
                        using var resStream = Assembly.GetExecutingAssembly().GetManifestResourceStream("LocalAIDevSetup.Assets.payload.zip");
                        if (resStream == null)
                            throw new FileNotFoundException("Не найден пакет установки (package.json или встроенный payload.zip).");
                        Log("Распаковка встроенного пакета приложения...", 25);
                        using var archive = new ZipArchive(resStream, ZipArchiveMode.Read);
                        archive.ExtractToDirectory(dstNorm, overwriteFiles: true);
                    }

                    if (_optOllamaTuning)
                    {
                        Log("Настройка переменных ускорения Ollama...", 45);
                        Environment.SetEnvironmentVariable("OLLAMA_FLASH_ATTENTION", "1", EnvironmentVariableTarget.User);
                        Environment.SetEnvironmentVariable("OLLAMA_KV_CACHE_TYPE", "q8_0", EnvironmentVariableTarget.User);
                    }

                    if (_hasWinget)
                    {
                        if (_optInstallNode && !_hasNode) WingetInstall("OpenJS.NodeJS.LTS", "Node.js LTS", 60);
                        if (_optInstallOllama && !_hasOllama) WingetInstall("Ollama.Ollama", "Ollama", 75);
                        if (_optInstallGit && !_hasGit) WingetInstall("Git.Git", "Git", 85);
                    }

                    Log("Создание ярлыков...", 92);
                    var exePath = IOPath.Combine(dstNorm, "app", "LocalAIDev.exe");
                    if (_optDesktopShortcut)
                        CreateShortcut(IOPath.Combine(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory), "Local AI Dev.lnk"), exePath, dstNorm);
                    if (_optStartMenuShortcut)
                        CreateShortcut(IOPath.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Programs), "Local AI Dev.lnk"), exePath, dstNorm);

                    Log("Установка завершена успешно.", 100);
                });
                _done = true;
                _installing = false;
                _step = 3;
                RenderStep();
            }
            catch (Exception ex)
            {
                Log("Ошибка установки: " + ex.Message);
                _installing = false;
                BtnCancel.IsEnabled = true;
                BtnBack.IsEnabled = true;
            }
        }

        private void WingetInstall(string id, string label, int prog)
        {
            Log($"Установка {label} через winget...", prog);
            var p = Process.Start(new ProcessStartInfo("winget", $"install -e --id {id} --accept-source-agreements --accept-package-agreements --silent")
            {
                CreateNoWindow = true, UseShellExecute = false, RedirectStandardOutput = true, RedirectStandardError = true
            });
            p?.WaitForExit(300000);
        }

        private static void CopyDir(string src, string dst)
        {
            Directory.CreateDirectory(dst);
            foreach (var f in Directory.GetFiles(src))
                File.Copy(f, IOPath.Combine(dst, IOPath.GetFileName(f)), true);
            foreach (var d in Directory.GetDirectories(src))
                CopyDir(d, IOPath.Combine(dst, IOPath.GetFileName(d)));
        }

        private static void CreateShortcut(string lnkPath, string targetExe, string workDir)
        {
            var script = $"$s=(New-Object -ComObject WScript.Shell).CreateShortcut('{lnkPath.Replace("'", "''")}');" +
                         $"$s.TargetPath='{targetExe.Replace("'", "''")}';" +
                         $"$s.WorkingDirectory='{workDir.Replace("'", "''")}';" +
                         $"$s.IconLocation='{targetExe.Replace("'", "''")},0';" +
                         $"$s.Description='Local AI Dev';$s.Save()";
            var p = Process.Start(new ProcessStartInfo("powershell.exe", $"-NoProfile -ExecutionPolicy Bypass -Command \"{script}\"")
            {
                CreateNoWindow = true, UseShellExecute = false
            });
            p?.WaitForExit(5000);
        }

        private static SolidColorBrush Brush(string hex) => new((Color)ColorConverter.ConvertFromString(hex));
        private static TextBlock TitleText(string t) => new() { Text = t, FontSize = 20, FontWeight = FontWeights.SemiBold, Foreground = Brush("#E7E4DC"), Margin = new Thickness(0, 0, 0, 8) };
        private static TextBlock MutedText(string t) => new() { Text = t, FontSize = 13, Foreground = Brush("#A39F95"), TextWrapping = TextWrapping.Wrap, LineHeight = 19, Margin = new Thickness(0, 0, 0, 14) };
        private static Border Card() => new() { Background = Brush("#1F2124"), BorderBrush = Brush("#373A40"), BorderThickness = new Thickness(1), CornerRadius = new CornerRadius(10), Padding = new Thickness(14) };

        private static UIElement StatusRow(string name, string detail, bool ok)
        {
            var dock = new DockPanel { Margin = new Thickness(0, 0, 0, 8) };
            var right = new TextBlock { Text = detail, FontSize = 12.5, Foreground = Brush(ok ? "#92C383" : "#E0A93B") };
            DockPanel.SetDock(right, Dock.Right);
            dock.Children.Add(right);
            dock.Children.Add(new TextBlock { Text = name, FontSize = 13, Foreground = Brush("#E7E4DC") });
            return dock;
        }

        private static CheckBox OptionCheck(string label, bool initial, Action<bool> onChanged)
        {
            var cb = new CheckBox
            {
                Content = label, IsChecked = initial, Foreground = Brush("#E7E4DC"), FontSize = 12.8,
                Margin = new Thickness(0, 0, 0, 8), Cursor = System.Windows.Input.Cursors.Hand,
            };
            cb.Checked += (_, _) => onChanged(true);
            cb.Unchecked += (_, _) => onChanged(false);
            return cb;
        }
    }
}
