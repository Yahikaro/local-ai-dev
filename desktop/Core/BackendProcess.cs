using System;
using System.Diagnostics;
using System.IO;
using System.Net.Http;
using System.Threading.Tasks;

namespace LocalAIDev.Core
{
    public sealed class BackendProcess : IDisposable
    {
        private Process? _proc;
        public string BaseUrl { get; }
        public string RepoRoot { get; }

        public BackendProcess()
        {
            var port = Environment.GetEnvironmentVariable("LAD_PORT");
            if (string.IsNullOrWhiteSpace(port)) port = "7471";
            BaseUrl = $"http://127.0.0.1:{port}";
            RepoRoot = FindRepoRoot();
        }

        private static string FindRepoRoot()
        {
            var dirs = new[] { AppContext.BaseDirectory, Directory.GetCurrentDirectory() };
            foreach (var start in dirs)
            {
                var cur = new DirectoryInfo(start);
                for (int i = 0; i < 6 && cur != null; i++, cur = cur.Parent)
                {
                    if (File.Exists(Path.Combine(cur.FullName, "src", "server.mjs")))
                        return cur.FullName;
                }
            }
            return Directory.GetCurrentDirectory();
        }

        public async Task<bool> IsAliveAsync()
        {
            try
            {
                using var hc = new HttpClient { Timeout = TimeSpan.FromMilliseconds(1200) };
                using var r = await hc.GetAsync(BaseUrl + "/api/lan/status");
                return r.IsSuccessStatusCode;
            }
            catch { return false; }
        }

        private async Task<bool> IsOldServerAsync()
        {
            try
            {
                using var hc = new HttpClient { Timeout = TimeSpan.FromMilliseconds(1200) };
                using var r = await hc.GetAsync(BaseUrl + "/api/state");
                return r.IsSuccessStatusCode;
            }
            catch { return false; }
        }

        public async Task EnsureRunningAsync()
        {
            if (await IsAliveAsync()) return;
            if (await IsOldServerAsync())
                throw new InvalidOperationException("На порту уже работает старая версия Local AI Dev (запущена до обновления). Закройте её: Настройки → «Закрыть приложение полностью», либо завершите процесс node.exe в диспетчере задач, и запустите приложение снова.");
            var serverFile = Path.Combine(RepoRoot, "src", "server.mjs");
            if (!File.Exists(serverFile))
                throw new FileNotFoundException("Не найден сервер Local AI Dev: " + serverFile);

            var psi = new ProcessStartInfo
            {
                FileName = "node",
                Arguments = "\"" + serverFile + "\"",
                WorkingDirectory = RepoRoot,
                CreateNoWindow = true,
                UseShellExecute = false,
                WindowStyle = ProcessWindowStyle.Hidden,
            };
            _proc = Process.Start(psi);

            for (int i = 0; i < 25; i++)
            {
                await Task.Delay(300);
                if (await IsAliveAsync()) return;
                if (_proc != null && _proc.HasExited)
                    throw new InvalidOperationException("Сервер Node.js завершился сразу после запуска (код " + _proc.ExitCode + "). Проверьте, установлен ли Node.js 22.13+.");
            }
            throw new TimeoutException("Не удалось дождаться запуска локального сервера на " + BaseUrl);
        }

        public async Task ShutdownBackendAsync(ApiClient api)
        {
            try { await api.PostAsync("/api/models/unload", new { }); } catch { }
            try { await api.PostAsync("/api/quit", new { }); } catch { }
            await Task.Delay(250);
            Dispose();
        }

        public void Dispose()
        {
            try
            {
                if (_proc != null && !_proc.HasExited)
                    _proc.Kill(entireProcessTree: true);
            }
            catch { }
        }
    }
}
