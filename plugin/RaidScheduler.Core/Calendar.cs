namespace RaidScheduler.Core;

/// <summary>One upcoming raid on the calendar. ClashesWith names the other statics with a raid at the same time.</summary>
public sealed record CalendarEntry(string StaticName, RaidSummary Raid, IReadOnlyList<string> ClashesWith);

public static class Calendar
{
    /// <summary>
    /// Merges every static's upcoming confirmed raids by start time and marks overlaps between different statics.
    /// Raids are half-open [start, end), so back-to-back raids do not clash. A static's own raids are not compared
    /// with each other (the Worker already refuses overlapping raids inside one static).
    /// </summary>
    public static IReadOnlyList<CalendarEntry> Build(
        IEnumerable<(string StaticName, IEnumerable<RaidSummary> Raids)> sources, long nowSlot)
    {
        var kept = sources
            .SelectMany(s => s.Raids
                .Where(r => r.Status == "confirmed" && r.EndSlot > nowSlot)
                .Select(r => (s.StaticName, Raid: r)))
            .ToList();

        return kept
            .OrderBy(x => x.Raid.StartSlot)
            .ThenBy(x => x.StaticName, StringComparer.Ordinal)
            .Select(x => new CalendarEntry(
                x.StaticName,
                x.Raid,
                kept.Where(o => o.StaticName != x.StaticName
                                && o.Raid.StartSlot < x.Raid.EndSlot && x.Raid.StartSlot < o.Raid.EndSlot)
                    .Select(o => o.StaticName)
                    .Distinct()
                    .OrderBy(n => n, StringComparer.Ordinal)
                    .ToList()))
            .ToList();
    }

    /// <summary>The static's name, or "Static N" (1-based) when it is blank.</summary>
    public static string DisplayName(string? name, int index) =>
        string.IsNullOrWhiteSpace(name) ? $"Static {index + 1}" : name.Trim();
}
