using RaidScheduler.Core;

namespace RaidScheduler.Tests;

public class CellSlotsTests
{
    static readonly TimeZoneInfo Utc = TimeZoneInfo.Utc;
    static readonly VisibleHours Evening = new(17, 2); // 17:00 through 01:00, rows after midnight are the next day
    static readonly WeekWindow Week = WeekWindow.For(new DateTime(2026, 12, 16), Utc, Evening.OverflowHours); // Monday 2026-12-14

    static long Slot(int y, int mo, int d, int h) => new DateTimeOffset(y, mo, d, h, 0, 0, TimeSpan.Zero).ToUnixTimeSeconds() / 3600;

    [Fact]
    public void ARowBeforeMidnightIsOnThatDayAndARowAfterIsOnTheNextDay()
    {
        Assert.Equal(Slot(2026, 12, 14, 17), CellSlots.SlotAt(Week, Evening, Utc, 0, 0));   // Mon 17:00
        Assert.Equal(Slot(2026, 12, 15, 1), CellSlots.SlotAt(Week, Evening, Utc, 0, 8));    // Mon night 01:00 is Tue 01:00
        Assert.Equal(Slot(2026, 12, 20, 18), CellSlots.SlotAt(Week, Evening, Utc, 6, 1));   // Sun 18:00
    }

    [Fact]
    public void MatchesTheSlotTheWeekGridUsesForEveryCell()
    {
        var grid = new WeekGrid(Week, Evening, Utc, new WeekData(1, new List<MemberInfo>(), new List<long>(), new Dictionary<string, List<long>>(), new List<RaidSummary>()));
        for (var d = 0; d < WeekGrid.Days; d++)
            for (var r = 0; r < grid.RowCount; r++)
                Assert.Equal(grid.SlotAt(d, r), CellSlots.SlotAt(Week, Evening, Utc, d, r));
    }
}
