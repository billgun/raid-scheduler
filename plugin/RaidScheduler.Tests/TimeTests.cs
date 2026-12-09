using RaidScheduler.Core;

namespace RaidScheduler.Tests;

public class TimeTests
{
    static readonly TimeZoneInfo Utc = TimeZoneInfo.Utc;
    static TimeZoneInfo Eastern => TimeZoneInfo.FindSystemTimeZoneById("Eastern Standard Time"); // Windows-only plugin

    [Fact]
    public void SlotIsFloorOfUnixHours()
    {
        Assert.Equal(1, TimeSlots.NowSlot(DateTimeOffset.Parse("1970-01-01T01:30:00Z")));
        var x = new DateTime(2026, 12, 9, 10, 45, 0, DateTimeKind.Unspecified);
        Assert.Equal(new DateTime(2026, 12, 9, 10, 0, 0), TimeSlots.ToLocal(TimeSlots.ToSlot(x, Utc), Utc));
    }

    [Fact]
    public void VisibleHoursDefault()
    {
        var v = new VisibleHours(17, 2);
        Assert.Equal(new[] { 17, 18, 19, 20, 21, 22, 23, 0, 1 }, v.Rows);
        Assert.Equal(2, v.OverflowHours);
        Assert.False(v.RowIsNextDay(6));
        Assert.True(v.RowIsNextDay(7));
        Assert.Equal(24, new VisibleHours(0, 0).Rows.Count);
        Assert.Equal(0, new VisibleHours(0, 0).OverflowHours);
        Assert.Equal(8, new VisibleHours(9, 17).Rows.Count);
        Assert.Equal(0, new VisibleHours(9, 17).OverflowHours);
        Assert.Throws<ArgumentOutOfRangeException>(() => new VisibleHours(24, 1));
        Assert.Throws<ArgumentOutOfRangeException>(() => new VisibleHours(1, -1));
    }

    [Fact]
    public void WeekWindowInUtc()
    {
        var w = WeekWindow.For(new DateTime(2026, 12, 9), Utc, 2); // a Wednesday
        Assert.Equal(new DateTime(2026, 12, 7), w.MondayLocal);
        Assert.Equal(168 + 2, w.To - w.From);
        Assert.Equal(new DateTime(2026, 12, 7), WeekWindow.For(new DateTime(2026, 12, 13, 23, 0, 0), Utc, 0).MondayLocal); // Sunday belongs to the week before
        Assert.Throws<ArgumentOutOfRangeException>(() => WeekWindow.For(new DateTime(2026, 12, 9), Utc, 25));
    }

    [Fact]
    public void HalfHourZone()
    {
        var tz = TimeZoneInfo.CreateCustomTimeZone("t", TimeSpan.FromMinutes(330), "t", "t");
        var start = new DateTime(2026, 12, 7);
        var slots = Enumerable.Range(0, 24).Select(i => TimeSlots.ToSlot(start.AddHours(i), tz)).ToList();
        Assert.Equal(24, slots.Distinct().Count());
        for (int i = 1; i < slots.Count; i++) Assert.Equal(slots[i - 1] + 1, slots[i]);
    }

    [Fact]
    public void SpringForwardWeek()
    {
        var w = WeekWindow.For(new DateTime(2026, 3, 4), Eastern, 2); // week of Mon 2026-03-02, DST starts Sun 03-08
        Assert.Equal(167 + 2, w.To - w.From);
        Assert.InRange(w.To - w.From, 1, 336);
        TimeSlots.ToSlot(new DateTime(2026, 3, 8, 2, 30, 0), Eastern); // does not exist locally; must not throw
    }

    [Fact]
    public void FallBackWeek()
    {
        var w = WeekWindow.For(new DateTime(2026, 10, 28), Eastern, 2); // week of Mon 2026-10-26, DST ends Sun 11-01
        Assert.Equal(169 + 2, w.To - w.From);
    }

    [Fact]
    public void WindowNeverExceedsTheCap()
    {
        var plus14 = TimeZoneInfo.CreateCustomTimeZone("p14", TimeSpan.FromHours(14), "p14", "p14");
        foreach (var tz in new[] { Eastern, plus14, Utc })
            for (var d = new DateTime(2026, 1, 1); d < new DateTime(2027, 1, 1); d = d.AddDays(7))
                Assert.True(WeekWindow.For(d, tz, 24).To - WeekWindow.For(d, tz, 24).From <= 336);
    }
}
