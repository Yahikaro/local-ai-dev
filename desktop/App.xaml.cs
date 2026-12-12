using System;
using System.Linq;
using System.Windows;
using LocalAIDev.Core;

namespace LocalAIDev
{
    public partial class App : Application
    {
        private SingleInstance? _single;
        private BackendProcess? _backend;
        private MainWindow? _mainWindow;

        protected override async void OnStartup(StartupEventArgs e)
        {
            base.OnStartup(e);

            if (e.Args.Contains("--self-test"))
            {
                RunSelfTest();
                Shutdown(0);
                return;
            }

            _single = new SingleInstance();
            if (!_single.IsPrimary)
            {
                SingleInstance.SignalExisting();
                _single.Dispose();
                Shutdown(0);
                return;
            }

            var prefs = ThemeManager.LoadPrefs();
            ThemeManager.Apply(prefs.Theme);

            _backend = new BackendProcess();
            try
            {
                await _backend.EnsureRunningAsync();
            }
            catch (Exception ex)
            {
                MessageBox.Show(
                    "Не удалось запустить локальное ядро Local AI Dev:\n\n" + ex.Message,
                    "Local AI Dev",
                    MessageBoxButton.OK,
                    MessageBoxImage.Error);
                _single.Dispose();
                Shutdown(1);
                return;
            }

            _mainWindow = new MainWindow(_backend, prefs);
            MainWindow = _mainWindow;
            _mainWindow.Show();

            _single.StartListening(() =>
            {
                Dispatcher.BeginInvoke(new Action(() => _mainWindow.BringToFront()));
            });
        }

        private void RunSelfTest()
        {
            foreach (var t in ThemeManager.Themes)
                ThemeManager.Apply(t.Key);
            ThemeManager.ResetToDefault();
            if (ThemeManager.CurrentKey != "dark")
                throw new InvalidOperationException("Theme reset failed");

            var qr = QrCode.RenderImage("http://192.168.1.15:7471");
            if (qr.Width < 100)
                throw new InvalidOperationException("QR render failed");

            var md = MarkdownRenderer.Render("# Заголовок\n\n- пункт 1\n\n```js\nconsole.log(1);\n```\n\n| A | B |\n|---|---|\n| 1 | 2 |");
            if (md == null)
                throw new InvalidOperationException("Markdown render failed");

            var stream = GetResourceStream(new Uri("pack://application:,,,/Assets/app.ico"));
            if (stream == null || stream.Stream.Length < 1000)
                throw new InvalidOperationException("Embedded app.ico resource missing");

            Console.WriteLine("DESKTOP_SELF_TEST_OK");
        }

        protected override void OnExit(ExitEventArgs e)
        {
            _single?.Dispose();
            base.OnExit(e);
        }
    }
}
