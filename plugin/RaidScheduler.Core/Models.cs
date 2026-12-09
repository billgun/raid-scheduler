namespace RaidScheduler.Core;

// Shapes of the Worker's JSON. Property names are camelCase on the wire; ApiClient reads and writes
// them with JsonSerializerDefaults.Web. Slots are UTC hour indexes (see TimeSlots).

/// <summary>The caller's profile. NotifyChannel/NotifyDm are their own settings; the rest describes the group.</summary>
public sealed record MeResponse(
    long MemberId, string DisplayName, long GroupId, bool IsLeader, bool AnnouncePost, int MemberCount, int DmOnCount,
    bool NotifyChannel, bool NotifyDm);

/// <summary>IsLeader is a cached, display-only flag from the Worker (it can lag); it defaults to false when absent.</summary>
public sealed record MemberInfo(long Id, string DisplayName, bool IsLeader = false);

public sealed record RaidSummary(
    long Id, long StartSlot, long EndSlot, string? Title, string? DutyName, string Status);

/// <summary>Answer of GET /api/week. Availability maps a slot (as text) to the ids of members free then.</summary>
public sealed record WeekData(
    long Me,
    List<MemberInfo> Members,
    List<long> Mine,
    Dictionary<string, List<long>> Availability,
    List<RaidSummary> Raids);

public sealed record CreateRaidRequest(
    long StartSlot, long EndSlot, string? Title, long? DutyId, string? DutyName);

public sealed record RaidResponse(RaidSummary Raid, List<string> DmFailed);

// Sign-in and statics (see the Worker's /auth/* and /api/statics).

/// <summary>Answer of POST /auth/start: open Url in the browser, keep LoginId for the exchange.</summary>
public sealed record LoginStart(string LoginId, string Url);

/// <summary>Answer of POST /auth/exchange. Token is the session token; keep it private.</summary>
public sealed record SessionResponse(string Token, string DisplayName);

/// <summary>A static the signed-in user can see: joined, or joinable because they are in its Discord server.</summary>
/// <summary>IsLeader is checked live by the Worker for joined statics; the join answer omits it, so it defaults to false.</summary>
public sealed record StaticInfo(long GroupId, string Name, bool Joined, bool IsLeader = false);

public sealed record StaticsResponse(List<StaticInfo> Statics);

/// <summary>A confirmed raid in one of the caller's joined statics (answer of GET /api/overview).</summary>
public sealed record OverviewRaid(long GroupId, long Id, long StartSlot, long EndSlot, string? Title, string? DutyName);

public sealed record OverviewResponse(List<OverviewRaid> Raids);
