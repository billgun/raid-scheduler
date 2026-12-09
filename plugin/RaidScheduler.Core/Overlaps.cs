namespace RaidScheduler.Core;

/// <summary>Two statics have a raid at the same time, during [StartSlot, EndSlot). GroupIdA is the lower id.</summary>
public sealed record Overlap(long StartSlot, long EndSlot, long GroupIdA, long GroupIdB);

public static class Overlaps
{
    /// <summary>Every pair of raids from two different statics whose ranges truly intersect (touching ends do not), sorted by start.</summary>
    public static IReadOnlyList<Overlap> Find(IEnumerable<OverviewRaid> raids)
    {
        var list = raids.ToList();
        var found = new List<Overlap>();
        for (var i = 0; i < list.Count; i++)
            for (var j = i + 1; j < list.Count; j++)
            {
                var a = list[i];
                var b = list[j];
                if (a.GroupId == b.GroupId) continue;
                var start = Math.Max(a.StartSlot, b.StartSlot);
                var end = Math.Min(a.EndSlot, b.EndSlot);
                if (start >= end) continue;
                found.Add(new Overlap(start, end, Math.Min(a.GroupId, b.GroupId), Math.Max(a.GroupId, b.GroupId)));
            }
        return found.OrderBy(o => o.StartSlot).ThenBy(o => o.GroupIdA).ThenBy(o => o.GroupIdB).ToList();
    }
}
