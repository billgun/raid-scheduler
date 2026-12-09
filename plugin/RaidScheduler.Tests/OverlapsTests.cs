using RaidScheduler.Core;

namespace RaidScheduler.Tests;

public class OverlapsTests
{
    static OverviewRaid R(long group, long id, long start, long end) => new(group, id, start, end, null, null);

    [Fact]
    public void RaidsOfDifferentStaticsThatIntersectOverlapOnTheIntersection()
    {
        var o = Assert.Single(Overlaps.Find(new[] { R(1, 1, 100, 104), R(2, 2, 102, 106) }));
        Assert.Equal(new Overlap(102, 104, 1, 2), o);
    }

    [Fact]
    public void RangesThatOnlyTouchDoNotOverlap()
    {
        Assert.Empty(Overlaps.Find(new[] { R(1, 1, 100, 103), R(2, 2, 103, 106) }));
    }

    [Fact]
    public void RaidsOfTheSameStaticNeverOverlap()
    {
        Assert.Empty(Overlaps.Find(new[] { R(1, 1, 100, 104), R(1, 2, 102, 106) }));
    }

    [Fact]
    public void ThreeMutuallyOverlappingStaticsGiveThreePairs()
    {
        var o = Overlaps.Find(new[] { R(1, 1, 100, 104), R(2, 2, 100, 104), R(3, 3, 100, 104) });
        Assert.Equal(3, o.Count);
        Assert.Equal(new[] { (1L, 2L), (1L, 3L), (2L, 3L) }, o.Select(x => (x.GroupIdA, x.GroupIdB)).ToArray());
    }

    [Fact]
    public void NoRaidsGiveNoOverlaps()
    {
        Assert.Empty(Overlaps.Find(Array.Empty<OverviewRaid>()));
    }

    [Fact]
    public void TheGroupsAreAlwaysOrderedLowerIdFirstAndResultsSortedByStart()
    {
        var o = Overlaps.Find(new[] { R(5, 1, 200, 203), R(2, 2, 200, 203), R(1, 3, 100, 103), R(3, 4, 101, 104) });
        Assert.Equal(new[] { (101L, 1L, 3L), (200L, 2L, 5L) }, o.Select(x => (x.StartSlot, x.GroupIdA, x.GroupIdB)).ToArray());
    }
}
