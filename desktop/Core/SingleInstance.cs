using System;
using System.IO;
using System.IO.Pipes;
using System.Threading;
using System.Threading.Tasks;

namespace LocalAIDev.Core
{
    public sealed class SingleInstance : IDisposable
    {
        private const string MutexName = @"Local\LocalAIDev_Desktop_Mutex_v1";
        private const string PipeName = "LocalAIDev_Desktop_ActivatePipe_v1";
        private readonly Mutex _mutex;
        private readonly bool _owns;
        private CancellationTokenSource? _cts;

        public bool IsPrimary => _owns;

        public SingleInstance()
        {
            _mutex = new Mutex(true, MutexName, out _owns);
        }

        public static void SignalExisting()
        {
            try
            {
                using var client = new NamedPipeClientStream(".", PipeName, PipeDirection.Out);
                client.Connect(600);
                using var sw = new StreamWriter(client);
                sw.WriteLine("SHOW");
                sw.Flush();
            }
            catch { }
        }

        public void StartListening(Action onActivate)
        {
            if (!_owns) return;
            _cts = new CancellationTokenSource();
            var token = _cts.Token;
            _ = Task.Run(async () =>
            {
                while (!token.IsCancellationRequested)
                {
                    try
                    {
                        using var server = new NamedPipeServerStream(PipeName, PipeDirection.In, 1, PipeTransmissionMode.Byte, PipeOptions.Asynchronous);
                        await server.WaitForConnectionAsync(token);
                        using var sr = new StreamReader(server);
                        var line = await sr.ReadLineAsync();
                        if (line == "SHOW") onActivate();
                    }
                    catch (OperationCanceledException) { break; }
                    catch { await Task.Delay(250, token).ConfigureAwait(false); }
                }
            }, token);
        }

        public void Dispose()
        {
            try { _cts?.Cancel(); } catch { }
            try { if (_owns) _mutex.ReleaseMutex(); } catch { }
            _mutex.Dispose();
        }
    }
}
