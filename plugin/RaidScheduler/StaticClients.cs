using RaidScheduler.Core;

namespace RaidScheduler;

/// <summary>
/// API clients. All read the server address and session token from the configuration on every call, so signing in
/// or out and switching statics apply at once. All share one HttpClient. The token only ever goes to the one
/// configured server.
/// </summary>
public sealed class StaticClients
{
    readonly HttpClient http;
    readonly Configuration config;

    public StaticClients(HttpClient http, Configuration config)
    {
        this.http = http;
        this.config = config;
        ForActive = new ApiClient(http, () => (config.ServerUrl, config.SessionToken, config.ActiveStaticId == 0 ? null : config.ActiveStaticId));
        Anonymous = new ApiClient(http, () => (config.ServerUrl, config.SessionToken, (long?)null));
    }

    /// <summary>Token plus the active static: for everything the main window does.</summary>
    public ApiClient ForActive { get; }

    /// <summary>Token, no static: for sign-in, the statics list, joining and signing out.</summary>
    public ApiClient Anonymous { get; }

    /// <summary>Token plus one particular static (the calendar loads each joined static this way).</summary>
    public ApiClient For(long groupId) => new(http, () => (config.ServerUrl, config.SessionToken, (long?)groupId));
}
