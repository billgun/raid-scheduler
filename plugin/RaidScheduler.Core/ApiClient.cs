using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace RaidScheduler.Core;

/// <summary>An error from the Worker (Status is its HTTP status) or from the client itself (Status 0).</summary>
public sealed record ApiError(int Status, string Code, string Message);

/// <summary>Either a Value or an Error. The client never throws into the UI; it returns one of these.</summary>
public sealed class ApiResult<T>
{
    public bool Ok { get; }
    public T? Value { get; }
    public ApiError? Error { get; }

    ApiResult(bool ok, T? value, ApiError? error) { Ok = ok; Value = value; Error = error; }

    public static ApiResult<T> Success(T value) => new(true, value, null);
    public static ApiResult<T> Failure(ApiError error) => new(false, default, error);
}

/// <summary>
/// Talks to the Worker. Errors the client makes itself use these codes:
/// not_configured, network, timeout, bad_response. Everything else is the Worker's own error code.
/// </summary>
public sealed class ApiClient
{
    static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web)
    {
        DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull,
        // A 200 with the wrong JSON shape (e.g. a mistyped URL pointing at another service) must be an error,
        // not a model full of nulls that would throw later on the draw thread.
        RespectRequiredConstructorParameters = true,
        RespectNullableAnnotations = true,
    };

    readonly HttpClient http;
    readonly Func<(string BaseUrl, string Token, long? StaticId)> settings;
    readonly TimeSpan timeout;

    /// <param name="settings">Read on every call, so edits in the settings window apply immediately.</param>
    public ApiClient(HttpClient http, Func<(string BaseUrl, string Token, long? StaticId)> settings, TimeSpan? timeout = null)
    {
        this.http = http;
        this.settings = settings;
        this.timeout = timeout ?? TimeSpan.FromSeconds(10);
    }

    public Task<ApiResult<MeResponse>> GetMeAsync() =>
        SendAsync<MeResponse>(HttpMethod.Get, "/api/me", null);

    public Task<ApiResult<WeekData>> GetWeekAsync(long from, long to) =>
        SendAsync<WeekData>(HttpMethod.Get, $"/api/week?from={from}&to={to}", null);

    public async Task<ApiResult<bool>> PutAvailabilityAsync(long from, long to, IReadOnlyList<long> slots)
    {
        var r = await SendAsync<OkResponse>(HttpMethod.Put, "/api/availability", new { from, to, slots });
        return r.Ok ? ApiResult<bool>.Success(true) : ApiResult<bool>.Failure(r.Error!);
    }

    public Task<ApiResult<RaidResponse>> CreateRaidAsync(CreateRaidRequest request) =>
        SendAsync<RaidResponse>(HttpMethod.Post, "/api/raids", request);

    /// <summary>Sets my own notification preferences; only the given ones are sent. Returns my updated profile.</summary>
    public Task<ApiResult<MeResponse>> SetNotifyAsync(bool? channel, bool? dm)
    {
        var body = new Dictionary<string, bool>();
        if (channel is { } c) body["channel"] = c;
        if (dm is { } d) body["dm"] = d;
        if (body.Count == 0)
            return Task.FromResult(Fail<MeResponse>(0, "bad_request", "Nothing to change."));
        return SendAsync<MeResponse>(HttpMethod.Put, "/api/notify", body);
    }

    /// <summary>Leader only: posts a fresh reminder for a confirmed raid that has not ended.</summary>
    public Task<ApiResult<RaidResponse>> RemindRaidAsync(long raidId) =>
        SendAsync<RaidResponse>(HttpMethod.Post, $"/api/raids/{raidId}/remind", null);

    public Task<ApiResult<RaidResponse>> CancelRaidAsync(long raidId) =>
        SendAsync<RaidResponse>(HttpMethod.Delete, $"/api/raids/{raidId}", null);

    // ---- Sign-in and account calls. None of these send X-Static. ----

    /// <summary>Starts a sign-in; needs no token. Open the returned Url in the browser.</summary>
    public Task<ApiResult<LoginStart>> StartLoginAsync() =>
        SendAsync<LoginStart>(HttpMethod.Post, "/auth/start", null, tokenRequired: false, sendStatic: false);

    /// <summary>Trades the code the user typed (sent as typed; the Worker normalises it) for a session token.</summary>
    public Task<ApiResult<SessionResponse>> ExchangeCodeAsync(string loginId, string code) =>
        SendAsync<SessionResponse>(HttpMethod.Post, "/auth/exchange", new { loginId, code }, tokenRequired: false, sendStatic: false);

    public Task<ApiResult<StaticsResponse>> GetStaticsAsync() =>
        SendAsync<StaticsResponse>(HttpMethod.Get, "/api/statics", null, sendStatic: false);

    public Task<ApiResult<StaticInfo>> JoinStaticAsync(long groupId) =>
        SendAsync<StaticInfo>(HttpMethod.Post, $"/api/statics/{groupId}/join", null, sendStatic: false);

    /// <summary>Confirmed raids of every static I have joined that overlap [from, to) in UTC slots, in one call.</summary>
    public Task<ApiResult<OverviewResponse>> GetOverviewAsync(long from, long to) =>
        SendAsync<OverviewResponse>(HttpMethod.Get, $"/api/overview?from={from}&to={to}", null, sendStatic: false);

    /// <summary>Leaves a static: my availability there is deleted, raids stay. True means I am no longer a member.</summary>
    public async Task<ApiResult<bool>> LeaveStaticAsync(long groupId)
    {
        var r = await SendAsync<LeaveResponse>(HttpMethod.Delete, $"/api/statics/{groupId}/membership", null, sendStatic: false);
        return r.Ok ? ApiResult<bool>.Success(!r.Value!.Joined) : ApiResult<bool>.Failure(r.Error!);
    }

    /// <summary>Ends this session only.</summary>
    public async Task<ApiResult<bool>> SignOutAsync()
    {
        var r = await SendAsync<OkResponse>(HttpMethod.Post, "/auth/signout", null, sendStatic: false);
        return r.Ok ? ApiResult<bool>.Success(true) : ApiResult<bool>.Failure(r.Error!);
    }

    /// <summary>Ends every session of this Discord account, on every device.</summary>
    public async Task<ApiResult<bool>> SignOutEverywhereAsync()
    {
        var r = await SendAsync<OkResponse>(HttpMethod.Post, "/auth/signout-all", null, sendStatic: false);
        return r.Ok ? ApiResult<bool>.Success(true) : ApiResult<bool>.Failure(r.Error!);
    }

    sealed record OkResponse(bool Ok);
    sealed record LeaveResponse(long GroupId, bool Joined);
    sealed record ErrorBody(string? Error, string? Message);

    static ApiResult<T> Fail<T>(int status, string code, string message) =>
        ApiResult<T>.Failure(new ApiError(status, code, message));

    async Task<ApiResult<T>> SendAsync<T>(
        HttpMethod method, string path, object? body, bool tokenRequired = true, bool sendStatic = true)
    {
        var (baseUrl, token, staticId) = settings();
        baseUrl = (baseUrl ?? "").Trim().TrimEnd('/');
        var hasToken = !string.IsNullOrWhiteSpace(token);
        if (tokenRequired && !hasToken)
            return Fail<T>(0, "not_configured", "Sign in with Discord first.");
        if (!Uri.TryCreate(baseUrl, UriKind.Absolute, out var uri) || uri.Scheme != Uri.UriSchemeHttps)
            return Fail<T>(0, "not_configured", "The server URL must start with https://");

        using var request = new HttpRequestMessage(method, baseUrl + path);
        if (hasToken) request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token.Trim());
        if (sendStatic && staticId is { } sid) request.Headers.Add("X-Static", sid.ToString());
        if (body is not null)
            request.Content = new StringContent(JsonSerializer.Serialize(body, Json), Encoding.UTF8, "application/json");

        using var cts = new CancellationTokenSource(timeout);
        try
        {
            using var response = await http.SendAsync(request, cts.Token);
            var text = await response.Content.ReadAsStringAsync(cts.Token);
            if (response.IsSuccessStatusCode)
            {
                var value = JsonSerializer.Deserialize<T>(text, Json);
                return value is null
                    ? Fail<T>((int)response.StatusCode, "bad_response", "The server sent an unexpected answer.")
                    : ApiResult<T>.Success(value);
            }
            var error = JsonSerializer.Deserialize<ErrorBody>(text, Json);
            return error?.Error is null
                ? Fail<T>((int)response.StatusCode, "bad_response", "The server sent an unexpected answer.")
                : Fail<T>((int)response.StatusCode, error.Error, error.Message ?? "The server refused the request.");
        }
        catch (OperationCanceledException)
        {
            return Fail<T>(0, "timeout", "The server took too long to answer.");
        }
        catch (HttpRequestException)
        {
            return Fail<T>(0, "network", "Couldn't reach the server.");
        }
        catch (JsonException)
        {
            return Fail<T>(0, "bad_response", "The server sent an unexpected answer.");
        }
    }
}
