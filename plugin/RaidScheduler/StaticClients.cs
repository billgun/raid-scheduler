using RaidScheduler.Core;

namespace RaidScheduler;

/// <summary>
/// API clients per static. Each client reads only its own static's URL and key, so a key is never sent to
/// another static's server. All share one HttpClient.
/// </summary>
public sealed class StaticClients
{
    readonly HttpClient http;

    public StaticClients(HttpClient http, Configuration config)
    {
        this.http = http;
        // Reads the active static on every call, so switching statics and editing settings apply at once.
        ForActive = new ApiClient(http, () => { var s = config.GetActive(); return (s.Url, s.Key, (long?)null); });
    }

    public ApiClient ForActive { get; }

    public ApiClient For(StaticConfig s) => new(http, () => (s.Url, s.Key, (long?)null));
}
