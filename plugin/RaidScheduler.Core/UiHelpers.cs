namespace RaidScheduler.Core;

public static class ConfirmPolicy
{
    /// <summary>True when confirming would notify nobody: channel post off and no member has DMs on.</summary>
    public static bool NobodyNotified(bool announcePost, int dmOnCount) => !announcePost && dmOnCount == 0;
}

public static class UpcomingRaids
{
    /// <summary>Confirmed raids that have not ended yet, soonest first.</summary>
    public static IReadOnlyList<RaidSummary> Filter(IEnumerable<RaidSummary> raids, long nowSlot) =>
        raids.Where(r => r.Status == "confirmed" && r.EndSlot > nowSlot).OrderBy(r => r.StartSlot).ToList();
}

public sealed record DutyEntry(uint Id, string Name);

public static class DutyFilter
{
    /// <summary>Case-insensitive substring match on the name; order kept; a blank query returns everything.</summary>
    public static IReadOnlyList<DutyEntry> Search(IReadOnlyList<DutyEntry> all, string query)
    {
        var q = query?.Trim() ?? "";
        if (q.Length == 0) return all;
        return all.Where(d => d.Name.Contains(q, StringComparison.OrdinalIgnoreCase)).ToList();
    }
}
