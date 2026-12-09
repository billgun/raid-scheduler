using RaidScheduler.Core;

namespace RaidScheduler.Tests;

public class CalendarTests
{
    static RaidSummary R(long id, long start, long end, string status = "confirmed") =>
        new(id, start, end, null, null, status);

    static IEnumerable<(string, IEnumerable<RaidSummary>)> Src(params (string name, RaidSummary[] raids)[] s) =>
        s.Select(x => (x.name, (IEnumerable<RaidSummary>)x.raids));

    [Fact]
    public void SortedByStartThenName()
    {
        var list = Calendar.Build(Src(("B", new[] { R(1, 20, 22) }), ("A", new[] { R(2, 20, 21), R(3, 10, 12) })), nowSlot: 0);
        Assert.Equal(new long[] { 3, 2, 1 }, list.Select(e => e.Raid.Id));
        Assert.Equal(new[] { "A", "A", "B" }, list.Select(e => e.StaticName));
    }

    [Fact]
    public void CancelledAndEndedRaidsAreDropped()
    {
        var list = Calendar.Build(Src(("A", new[] { R(1, 10, 12, "cancelled"), R(2, 1, 5), R(3, 5, 6), R(4, 6, 8) })), nowSlot: 5);
        // raid 2 ended at 5 (end == now counts as ended); raid 3 starts at 5 and runs, raid 4 is later
        Assert.Equal(new long[] { 3, 4 }, list.Select(e => e.Raid.Id));
    }

    [Fact]
    public void OverlapMarksBothAndNamesTheOtherStatic()
    {
        var list = Calendar.Build(Src(("A", new[] { R(1, 10, 14) }), ("B", new[] { R(2, 12, 16) })), 0);
        Assert.Equal(new[] { "B" }, list.Single(e => e.Raid.Id == 1).ClashesWith);
        Assert.Equal(new[] { "A" }, list.Single(e => e.Raid.Id == 2).ClashesWith);
    }

    [Fact]
    public void BackToBackRaidsDoNotClash()
    {
        var list = Calendar.Build(Src(("A", new[] { R(1, 10, 12) }), ("B", new[] { R(2, 12, 14) })), 0);
        Assert.All(list, e => Assert.Empty(e.ClashesWith));
    }

    [Fact]
    public void ARaidOverlappingTwoStaticsListsBothOnce()
    {
        var list = Calendar.Build(Src(
            ("A", new[] { R(1, 10, 20) }),
            ("B", new[] { R(2, 11, 12), R(3, 15, 16) }),
            ("C", new[] { R(4, 18, 19) })), 0);
        Assert.Equal(new[] { "B", "C" }, list.Single(e => e.Raid.Id == 1).ClashesWith);
    }

    [Fact]
    public void ClashesIgnoreCancelledAndEndedRaids()
    {
        var list = Calendar.Build(Src(("A", new[] { R(1, 10, 14) }), ("B", new[] { R(2, 11, 13, "cancelled"), R(3, 1, 3) })), nowSlot: 5);
        Assert.Empty(list.Single().ClashesWith);
    }

    [Fact]
    public void RaidsOfTheSameStaticAreNotComparedWithEachOther()
    {
        var list = Calendar.Build(Src(("A", new[] { R(1, 10, 14), R(2, 12, 16) })), 0);
        Assert.All(list, e => Assert.Empty(e.ClashesWith));
    }

    [Fact]
    public void EmptySourcesGiveAnEmptyList()
    {
        Assert.Empty(Calendar.Build(Src(), 0));
        Assert.Empty(Calendar.Build(Src(("A", Array.Empty<RaidSummary>())), 0));
    }

    [Theory]
    [InlineData("  Prog  ", 0, "Prog")]
    [InlineData(null, 0, "Static 1")]
    [InlineData("", 0, "Static 1")]
    [InlineData("   ", 2, "Static 3")]
    public void DisplayNameFallsBackToTheNumber(string? name, int index, string expected) =>
        Assert.Equal(expected, Calendar.DisplayName(name, index));
}
