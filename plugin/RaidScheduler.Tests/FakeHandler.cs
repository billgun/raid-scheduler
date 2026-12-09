using System.Net;

namespace RaidScheduler.Tests;

/// <summary>Stands in for the network: records the last request and answers with a canned response.</summary>
public sealed class FakeHandler : HttpMessageHandler
{
    public HttpStatusCode Status = HttpStatusCode.OK;
    public string Body = "{}";
    public TimeSpan Delay = TimeSpan.Zero;
    public Exception? Throw;

    public int RequestCount;
    public string? Method, Url, Authorization, RequestBody, StaticHeader;

    protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
    {
        RequestCount++;
        Method = request.Method.Method;
        Url = request.RequestUri?.ToString();
        Authorization = request.Headers.Authorization?.ToString();
        StaticHeader = request.Headers.TryGetValues("X-Static", out var v) ? string.Join(",", v) : null;
        RequestBody = request.Content is null ? null : await request.Content.ReadAsStringAsync(ct);
        if (Throw is not null) throw Throw;
        if (Delay > TimeSpan.Zero) await Task.Delay(Delay, ct);
        return new HttpResponseMessage(Status) { Content = new StringContent(Body) };
    }
}
