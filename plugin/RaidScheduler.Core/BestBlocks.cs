namespace RaidScheduler.Core;

/// <summary>A suggested raid block: [StartSlot, EndSlot) in UTC slots; FreeAllBlock raiders are free for every hour of it.</summary>
public sealed record Block(long StartSlot, long EndSlot, int FreeAllBlock, int MemberCount);

public static class BestBlocks
{
    /// <summary>
    /// For each local day, the best block of <paramref name="lengthHours"/> consecutive hours, then the best
    /// <paramref name="maxBlocks"/> days, shown in date order. "Best" is the most raiders free for the whole block, then
    /// the most free hours in total, then the earliest. A block belongs to the local day it starts on, even when it runs
    /// past midnight. Blocks that start in the past, include an hour nobody is free, or overlap a confirmed raid are
    /// never suggested.
    /// </summary>
    public static IReadOnlyList<Block> Find(WeekData week, long nowSlot, TimeZoneInfo zone, int lengthHours, int maxBlocks)
    {
        if (lengthHours is < 1 or > 5) throw new ArgumentOutOfRangeException(nameof(lengthHours), "A raid is 1 to 5 hours.");
        if (maxBlocks < 1) throw new ArgumentOutOfRangeException(nameof(maxBlocks));

        var free = new Dictionary<long, int>();
        foreach (var (key, ids) in week.Availability)
            if (long.TryParse(key, out var slot) && ids.Count > 0) free[slot] = ids.Distinct().Count();

        var raids = week.Raids.Where(r => r.Status == "confirmed").ToList();
        var bestPerDay = new Dictionary<DateOnly, (Block Block, int Total)>();

        foreach (var start in free.Keys)
        {
            if (start < nowSlot) continue;
            var end = start + lengthHours;
            int min = int.MaxValue, total = 0;
            var complete = true;
            for (var s = start; s < end; s++)
            {
                if (!free.TryGetValue(s, out var n)) { complete = false; break; }
                min = Math.Min(min, n);
                total += n;
            }
            if (!complete) continue;
            if (raids.Any(r => r.StartSlot < end && r.EndSlot > start)) continue;

            var day = DateOnly.FromDateTime(TimeSlots.ToLocal(start, zone));
            var candidate = (Block: new Block(start, end, min, week.Members.Count), Total: total);
            if (!bestPerDay.TryGetValue(day, out var current) || Better(candidate, current)) bestPerDay[day] = candidate;
        }

        // Best first, but never two blocks that share an hour: a night that runs past midnight would otherwise be
        // suggested twice (once per calendar day), and confirming both is refused as an overlap.
        var chosen = new List<Block>();
        foreach (var v in bestPerDay.Values
                     .OrderByDescending(v => v.Block.FreeAllBlock).ThenByDescending(v => v.Total).ThenBy(v => v.Block.StartSlot))
        {
            if (chosen.Count == maxBlocks) break;
            if (chosen.Any(c => c.StartSlot < v.Block.EndSlot && v.Block.StartSlot < c.EndSlot)) continue;
            chosen.Add(v.Block);
        }
        return chosen.OrderBy(b => b.StartSlot).ToList();
    }

    static bool Better((Block Block, int Total) a, (Block Block, int Total) b) =>
        a.Block.FreeAllBlock != b.Block.FreeAllBlock ? a.Block.FreeAllBlock > b.Block.FreeAllBlock
        : a.Total != b.Total ? a.Total > b.Total
        : a.Block.StartSlot < b.Block.StartSlot;
}
