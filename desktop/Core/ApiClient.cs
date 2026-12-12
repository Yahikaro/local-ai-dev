using System;
using System.IO;
using System.Net.Http;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Threading;
using System.Threading.Tasks;

namespace LocalAIDev.Core
{
    public sealed class ApiClient : IDisposable
    {
        private readonly HttpClient _http;
        public string BaseUrl { get; }

        public ApiClient(string baseUrl)
        {
            BaseUrl = baseUrl.TrimEnd('/');
            _http = new HttpClient { Timeout = TimeSpan.FromMinutes(5) };
        }

        public async Task<JsonNode?> GetAsync(string path, CancellationToken ct = default)
        {
            using var req = new HttpRequestMessage(HttpMethod.Get, BaseUrl + path);
            return await SendCoreAsync(req, ct);
        }

        public async Task<byte[]> GetBytesAsync(string path, CancellationToken ct = default)
        {
            using var res = await _http.GetAsync(BaseUrl + path, ct);
            res.EnsureSuccessStatusCode();
            return await res.Content.ReadAsByteArrayAsync(ct);
        }

        public Task<JsonNode?> PostAsync(string path, object? body = null, CancellationToken ct = default) =>
            SendJsonAsync(HttpMethod.Post, path, body ?? new { }, ct);

        public Task<JsonNode?> PutAsync(string path, object body, CancellationToken ct = default) =>
            SendJsonAsync(HttpMethod.Put, path, body, ct);

        public async Task<JsonNode?> DeleteAsync(string path, CancellationToken ct = default)
        {
            using var req = new HttpRequestMessage(HttpMethod.Delete, BaseUrl + path);
            return await SendCoreAsync(req, ct);
        }

        private async Task<JsonNode?> SendJsonAsync(HttpMethod method, string path, object body, CancellationToken ct)
        {
            var json = body is JsonNode jn ? jn.ToJsonString() : JsonSerializer.Serialize(body);
            using var req = new HttpRequestMessage(method, BaseUrl + path)
            {
                Content = new StringContent(json, Encoding.UTF8, "application/json")
            };
            return await SendCoreAsync(req, ct);
        }

        private async Task<JsonNode?> SendCoreAsync(HttpRequestMessage req, CancellationToken ct)
        {
            using var res = await _http.SendAsync(req, ct);
            var text = await res.Content.ReadAsStringAsync(ct);
            JsonNode? node = null;
            if (!string.IsNullOrWhiteSpace(text))
            {
                try { node = JsonNode.Parse(text); } catch { }
            }
            if (!res.IsSuccessStatusCode)
            {
                var err = node?["error"]?.GetValue<string>() ?? $"Ошибка {(int)res.StatusCode}";
                throw new InvalidOperationException(err);
            }
            return node;
        }

        public void Dispose() => _http.Dispose();
    }

    public sealed class SseClient : IDisposable
    {
        private readonly string _url;
        private readonly HttpClient _http = new HttpClient { Timeout = Timeout.InfiniteTimeSpan };
        private CancellationTokenSource? _cts;
        public event Action<JsonObject>? EventReceived;

        public SseClient(string baseUrl)
        {
            _url = baseUrl.TrimEnd('/') + "/api/events";
        }

        public void Start()
        {
            _cts = new CancellationTokenSource();
            var ct = _cts.Token;
            _ = Task.Run(async () =>
            {
                while (!ct.IsCancellationRequested)
                {
                    try
                    {
                        using var req = new HttpRequestMessage(HttpMethod.Get, _url);
                        using var res = await _http.SendAsync(req, HttpCompletionOption.ResponseHeadersRead, ct);
                        res.EnsureSuccessStatusCode();
                        using var stream = await res.Content.ReadAsStreamAsync(ct);
                        using var reader = new StreamReader(stream, Encoding.UTF8);
                        while (!ct.IsCancellationRequested)
                        {
                            var line = await reader.ReadLineAsync(ct);
                            if (line == null) break;
                            if (!line.StartsWith("data:")) continue;
                            var payload = line.Substring(5).Trim();
                            if (string.IsNullOrEmpty(payload)) continue;
                            if (JsonNode.Parse(payload) is JsonObject obj)
                                EventReceived?.Invoke(obj);
                        }
                    }
                    catch (OperationCanceledException) { break; }
                    catch { }
                    try { await Task.Delay(2000, ct); } catch { break; }
                }
            }, ct);
        }

        public void Dispose()
        {
            try { _cts?.Cancel(); } catch { }
            _http.Dispose();
        }
    }
}
