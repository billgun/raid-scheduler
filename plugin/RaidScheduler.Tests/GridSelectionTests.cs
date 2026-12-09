using RaidScheduler.Core;

namespace RaidScheduler.Tests;

public class GridSelectionTests
{
    static WeekGrid Grid(VisibleHours hours)
    {
        var w = WeekWindow.For(new DateTime(2026, 12, 9), TimeZoneInfo.Utc, hours.OverflowHours);
        var data = new WeekData(1, new() { new(1, "Me") }, new(), new(), new());
        return new WeekGrid(w, hours, TimeZoneInfo.Utc, data);
    }

    [Fact]
    public void StartExtendAndContains()
    {
        var s = new GridSelection();
        Assert.False(s.Active);
        s.Start(2, 3);
        s.Extend(2, 5);
        Assert.True(s.Active);
        Assert.True(s.Contains(2, 3));
        Assert.True(s.Contains(2, 5));
        Assert.False(s.Contains(2, 6));
        Assert.False(s.Contains(3, 4));
    }

    [Fact]
    public void ReturnsTheRaidRange()
    {
        var g = Grid(new VisibleHours(17, 2));
        var s = new GridSelection();
        s.Start(0, 2);
        s.Extend(0, 5);
        Assert.Equal(SelectionStatus.Ok, s.TryGetRange(g, out var start, out var end));
        Assert.Equal(4, end - start);
    }

    [Fact]
    public void TooLongIsReportedAndKept()
    {
        var g = Grid(new VisibleHours(0, 0));
        var s = new GridSelection();
        s.Start(0, 0);
        s.Extend(0, 12); // 13 hours
        Assert.Equal(SelectionStatus.TooLong, s.TryGetRange(g, out _, out _));
        Assert.True(s.Active);
    }

    [Fact]
    public void ClearMeansNone()
    {
        var s = new GridSelection();
        s.Start(1, 1);
        s.Clear();
        Assert.False(s.Active);
        Assert.Equal(SelectionStatus.None, s.TryGetRange(Grid(new VisibleHours(17, 2)), out _, out _));
    }

    [Fact]
    public void StaleSelectionAfterTheGridShrinksIsDroppedNotThrown()
    {
        // Selected the 01:00 row (index 8) of the 17-02 grid, then the visible hours became 18-22 (4 rows).
        var s = new GridSelection();
        s.Start(6, 8);
        var smaller = Grid(new VisibleHours(18, 22));
        Assert.Equal(SelectionStatus.None, s.TryGetRange(smaller, out _, out _));
        Assert.False(s.Active);
    }

    [Fact]
    public void ExtendIgnoresOtherDays()
    {
        var s = new GridSelection();
        s.Start(2, 3);
        s.Extend(4, 7); // dragged into another column: ignored
        Assert.True(s.Contains(2, 3));
        Assert.False(s.Contains(2, 7));
        Assert.False(s.Contains(4, 7));
    }
}
