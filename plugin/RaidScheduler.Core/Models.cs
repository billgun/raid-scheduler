namespace RaidScheduler.Core;

// Shapes of the Worker's JSON. Property names are camelCase on the wire; ApiClient reads and writes
// them with JsonSerializerDefaults.Web. Slots are UTC hour indexes (see TimeSlots).

/// <summary>The caller's profile. NotifyChannel/NotifyDm are their own settings; the rest describes the group.</summary>
public sealed record MeResponse(
    long MemberId, string DisplayName, long GroupId, bool IsLeader, bool AnnouncePost, int MemberCount, int DmOnCount,
    bool NotifyChannel, bool NotifyDm);

public sealed record MemberInfo(long Id, string DisplayName);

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
