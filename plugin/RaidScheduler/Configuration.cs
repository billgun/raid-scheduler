using Dalamud.Configuration;
using Dalamud.Plugin;
using RaidScheduler.Core;

namespace RaidScheduler;

/// <summary>Settings saved by Dalamud as the plugin's JSON config.</summary>
[Serializable]
public class Configuration : IPluginConfiguration
{
    public const string DefaultUrl = "https://raid-scheduler.billgun.workers.dev";

    public int Version { get; set; } = 3;

    /// <summary>The Worker's address. Editable, as the Dalamud guidelines recommend.</summary>
    public string ServerUrl { get; set; } = DefaultUrl;

    /// <summary>The session token from signing in with Discord. Treat it like a password; it is only ever sent to <see cref="ServerUrl"/>.</summary>
    public string SessionToken { get; set; } = "";

    public string SignedInAs { get; set; } = "";

    /// <summary>The static the main window shows. 0 = none.</summary>
    public long ActiveStaticId { get; set; }

    /// <summary>The statics you have joined, cached from the last statics list (for the picker and the calendar).</summary>
    // Starts empty on purpose: Dalamud loads the saved file with Newtonsoft, which ADDS saved items to a list
    // that already has some, so a default entry here would be duplicated at the front on every restart.
    public List<StaticInfo> KnownStatics { get; set; } = new();

    /// <summary>Visible grid rows: StartHour through EndHour (exclusive, may wrap past midnight).</summary>
    public int VisibleStartHour { get; set; } = 17;
    public int VisibleEndHour { get; set; } = 2;

    /// <summary>Best raid blocks: how long a raid is (1 to 5 hours) and how many days a week to suggest (1 to 4).</summary>
    public int RaidLengthHours { get; set; } = 3;
    public int RaidDaysPerWeek { get; set; } = 2;

    [NonSerialized] IDalamudPluginInterface? pluginInterface;

    public void Initialize(IDalamudPluginInterface pi) => pluginInterface = pi;

    public void Save() => pluginInterface?.SavePluginConfig(this);

    public bool IsSignedIn => !string.IsNullOrWhiteSpace(SessionToken);

    /// <summary>The active static, or null when none is chosen (or it is no longer in the joined list).</summary>
    public StaticInfo? Active => KnownStatics.FirstOrDefault(s => s.GroupId == ActiveStaticId);

    public static string Label(StaticInfo s) => string.IsNullOrWhiteSpace(s.Name) ? $"Static {s.GroupId}" : s.Name;

    /// <summary>Replaces the cached list with the joined ones from a fresh statics list, and keeps the active one valid.</summary>
    public void SetStatics(IEnumerable<StaticInfo> all)
    {
        KnownStatics = all.Where(s => s.Joined).ToList();
        if (Active is null) ActiveStaticId = KnownStatics.FirstOrDefault()?.GroupId ?? 0;
        Save();
    }

    /// <summary>Drops a static from the cache (I left it), and moves the active one if it was that static.</summary>
    public void Forget(long groupId)
    {
        KnownStatics = KnownStatics.Where(s => s.GroupId != groupId).ToList();
        if (ActiveStaticId == groupId) ActiveStaticId = KnownStatics.FirstOrDefault()?.GroupId ?? 0;
        Save();
    }

    /// <summary>Forgets the sign-in on this computer (the server side is ended separately by the sign-out calls).</summary>
    public void ClearSession()
    {
        SessionToken = "";
        SignedInAs = "";
        ActiveStaticId = 0;
        KnownStatics = new();
        Save();
    }

    /// <summary>
    /// The line to show for an error, with the side effects an error should have: a 401 means the sign-in is gone,
    /// so it is cleared here; "not a member" means that static is gone for me, so it is dropped from the cache.
    /// </summary>
    public string Describe(ApiError e, long? staticId = null)
    {
        if (e.Code == "unauthorized" && IsSignedIn)
        {
            ClearSession();
            return "Your sign-in expired. Sign in again.";
        }
        if (e.Code == "not_a_member")
        {
            var id = staticId ?? ActiveStaticId;
            KnownStatics = KnownStatics.Where(s => s.GroupId != id).ToList();
            if (ActiveStaticId == id) ActiveStaticId = KnownStatics.FirstOrDefault()?.GroupId ?? 0;
            Save();
        }
        return ErrorText.Describe(e);
    }
}
