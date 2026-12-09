using RaidScheduler.Core;

namespace RaidScheduler.Tests;

public class BestBlocksTests
{
    static long Slot(int y, int mo, int d, int h) => new DateTimeOffset(y, mo, d, h, 0, 0, TimeSpan.Zero).ToUnixTimeSeconds() / 3600;

    static readonly long B = Slot(2026, 12, 14, 18); // a UTC evening
    static readonly long Long_Ago = B - 1000;

    static WeekData Week(IEnumerable<(long slot, int free)> slots, int members = 8, params RaidSummary[] raids)
    {
        var avail = slots.Where(s => s.free > 0).ToDictionary(s => s.slot.ToString(), s => Enumerable.Range(1, s.free).Select(i => (long)i).ToList());
        return new WeekData(1, Enumerable.Range(1, members).Select(i => new MemberInfo(i, "m" + i)).ToList(), new List<long>(), avail, raids.ToList());
    }

    static IEnumerable<(long, int)> Run(long start, params int[] free) => free.Select((f, i) => (start + i, f));

    [Fact]
    public void FreeAllBlockIsTheLowestCountInsideTheBlock()
    {
        var blocks = BestBlocks.Find(Week(Run(B, 8, 7, 8)), Long_Ago, TimeZoneInfo.Utc, 3, 2);
        var b = Assert.Single(blocks);
        Assert.Equal(7, b.FreeAllBlock);
        Assert.Equal(8, b.MemberCount);
    }

    [Fact]
    public void EndSlotIsExclusiveStartPlusLength()
    {
        var b = Assert.Single(BestBlocks.Find(Week(Run(B + 2, 5, 5, 5, 5)), Long_Ago, TimeZoneInfo.Utc, 4, 1));
        Assert.Equal(B + 2, b.StartSlot);
        Assert.Equal(B + 2 + 4, b.EndSlot);
    }

    [Fact]
    public void OneBlockPerDayBestByLowestCountThenTotalThenEarliest()
    {
        // Same UTC day: window at B has min 6, window at B+4 has min 7 -> B+4 wins.
        var week = Week(Run(B, 6, 6, 6).Concat(Run(B + 4, 7, 7, 7)));
        var b = Assert.Single(BestBlocks.Find(week, Long_Ago, TimeZoneInfo.Utc, 3, 3));
        Assert.Equal(B + 4, b.StartSlot);
        // Tie on min: the larger total wins; a full tie goes to the earlier start.
        var tie = Week(Run(B, 6, 7, 6).Concat(Run(B + 4, 6, 6, 6)));
        Assert.Equal(B, Assert.Single(BestBlocks.Find(tie, Long_Ago, TimeZoneInfo.Utc, 3, 3)).StartSlot);
        var full = Week(Run(B, 6, 6, 6).Concat(Run(B + 4, 6, 6, 6)));
        Assert.Equal(B, Assert.Single(BestBlocks.Find(full, Long_Ago, TimeZoneInfo.Utc, 3, 3)).StartSlot);
    }

    [Fact]
    public void ABlockRunningPastLocalMidnightBelongsToTheDayItStartsOn()
    {
        var zone = TimeZoneInfo.CreateCustomTimeZone("plus530", TimeSpan.FromHours(5.5), "x", "x"); // not a whole hour
        // UTC 18:00..20:00 is local 23:30..01:30, one block that starts on Dec 14.
        var one = BestBlocks.Find(Week(Run(B, 8, 8, 8)), Long_Ago, zone, 3, 2);
        Assert.Equal(B, Assert.Single(one).StartSlot);
        // UTC 18:00..20:00 and 22:00..00:00 are local 23:30 Dec 14 and 03:30 Dec 15: two local days, two blocks
        // that do not overlap. (Grouped by UTC they would be one day and give one block.)
        var two = BestBlocks.Find(Week(Run(B, 8, 8, 8).Concat(Run(B + 4, 8, 8, 8))), Long_Ago, zone, 3, 2);
        Assert.Equal(new[] { B, B + 4 }, two.Select(x => x.StartSlot).ToArray());
    }

    [Fact]
    public void LocalDaysFollowDaylightSavingNotAFixedOffset()
    {
        var zone = FindEastern();
        // Clocks fall back on 2026-11-01 (06:00 UTC). Block Y starts 18:00 EST on Nov 1; block X starts 23:00 EST
        // on Nov 1 (04:00 UTC Nov 2). A fixed -4 offset would call X's start 00:00 Nov 2 and return two blocks.
        var y = Slot(2026, 11, 1, 23);
        var x = Slot(2026, 11, 2, 4);
        var week = Week(Run(y, 8, 8, 8).Concat(Run(x, 8, 8, 8)));
        var blocks = BestBlocks.Find(week, y - 1000, zone, 3, 3);
        Assert.Equal(y, Assert.Single(blocks).StartSlot);
    }

    static TimeZoneInfo FindEastern()
    {
        foreach (var id in new[] { "America/New_York", "Eastern Standard Time" })
            if (TimeZoneInfo.TryFindSystemTimeZoneById(id, out var z)) return z;
        throw new InvalidOperationException("No Eastern time zone on this machine.");
    }

    [Fact]
    public void NoBlockStartsInThePast()
    {
        var week = Week(Run(B, 8, 8, 8, 8));
        var blocks = BestBlocks.Find(week, B + 1, TimeZoneInfo.Utc, 3, 3);
        Assert.Equal(B + 1, Assert.Single(blocks).StartSlot);
    }

    [Fact]
    public void ABlockWithAnEmptyHourOrNoDataIsNeverReturned()
    {
        Assert.Empty(BestBlocks.Find(Week(Run(B, 8, 0, 8)), Long_Ago, TimeZoneInfo.Utc, 3, 3));
        Assert.Empty(BestBlocks.Find(Week(Array.Empty<(long, int)>()), Long_Ago, TimeZoneInfo.Utc, 3, 3));
    }

    [Fact]
    public void AConfirmedRaidBlocksOverlappingBlocksButACancelledOneDoesNot()
    {
        var slots = Run(B, 8, 8, 8, 8, 8, 8);
        var confirmed = new RaidSummary(1, B, B + 2, null, null, "confirmed");
        var cancelled = new RaidSummary(1, B, B + 2, null, null, "cancelled");
        // With a raid on [B, B+2) the first block that fits starts at B+2.
        Assert.Equal(B + 2, Assert.Single(BestBlocks.Find(Week(slots, 8, confirmed), Long_Ago, TimeZoneInfo.Utc, 3, 3)).StartSlot);
        Assert.Equal(B, Assert.Single(BestBlocks.Find(Week(slots, 8, cancelled), Long_Ago, TimeZoneInfo.Utc, 3, 3)).StartSlot);
    }

    [Fact]
    public void ResultsAreSortedByStartAndCappedAtMaxBlocks()
    {
        var d2 = B + 24;
        var d3 = B + 48;
        var week = Week(Run(B, 5, 5, 5).Concat(Run(d2, 8, 8, 8)).Concat(Run(d3, 7, 7, 7)));
        var blocks = BestBlocks.Find(week, Long_Ago, TimeZoneInfo.Utc, 3, 2);
        Assert.Equal(new[] { d2, d3 }, blocks.Select(x => x.StartSlot).ToArray()); // best two days, shown in date order
    }

    [Fact]
    public void TwoBestDaysThatShareAnHourAroundMidnightYieldOnlyTheBetterRanked()
    {
        // Mon 22:00 to Tue 01:00 (starts Monday) and Tue 00:00 to 03:00 (starts Tuesday) both rank best on their day
        // but share the 00:00 hour: it is one raid night, and confirming both would be refused as an overlap.
        var mon22 = Slot(2026, 12, 14, 22);
        var week = Week(Run(mon22, 8, 8, 8, 8, 8));
        var blocks = BestBlocks.Find(week, mon22 - 1000, TimeZoneInfo.Utc, 3, 2);
        var only = Assert.Single(blocks);
        Assert.Equal(mon22, only.StartSlot);
    }

    [Theory]
    [InlineData(0)]
    [InlineData(6)]
    public void LengthOutsideOneToFiveThrows(int length)
    {
        Assert.Throws<ArgumentOutOfRangeException>(() => BestBlocks.Find(Week(Run(B, 8)), Long_Ago, TimeZoneInfo.Utc, length, 1));
    }
}
