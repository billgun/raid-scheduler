using RaidScheduler.Core;

namespace RaidScheduler.Tests;

public class WeekGridTests
{
    static readonly TimeZoneInfo Utc = TimeZoneInfo.Utc;
    static long Slot(DateTime dt) => TimeSlots.ToSlot(dt, Utc);
    static readonly DateTime Monday = new(2026, 12, 7);

    // Members: 1 = me, 2 = Bo, 3 = Cy.
    static WeekData Data(IEnumerable<long> mine, Dictionary<long, long[]>? others = null)
    {
        var avail = new Dictionary<string, List<long>>();
        foreach (var s in mine) avail[s.ToString()] = new List<long> { 1 };
        foreach (var (slot, ids) in others ?? new())
        {
            if (!avail.TryGetValue(slot.ToString(), out var list)) avail[slot.ToString()] = list = new List<long>();
            list.AddRange(ids);
        }
        return new WeekData(1,
            new List<MemberInfo> { new(1, "Me"), new(2, "Bo"), new(3, "Cy") },
            mine.OrderBy(x => x).ToList(), avail, new List<RaidSummary>());
    }

    static WeekGrid Grid(WeekData data, DateTime? monday = null, VisibleHours? hours = null)
    {
        hours ??= new VisibleHours(17, 2);
        var w = WeekWindow.For(monday ?? Monday, Utc, hours.OverflowHours);
        return new WeekGrid(w, hours, Utc, data);
    }

    [Fact]
    public void ToggleMarksDirtyAndTogglingBackClearsIt()
    {
        var g = Grid(Data(Array.Empty<long>()));
        Assert.False(g.IsDirty);
        Assert.True(g.Toggle(0, 1));
        Assert.True(g.IsDirty);
        Assert.False(g.Toggle(0, 1));
        Assert.False(g.IsDirty);
        g.Toggle(0, 1);
        g.MarkSaved();
        Assert.False(g.IsDirty);
        Assert.True(g.IsMine(0, 1));
    }

    [Fact]
    public void RowsAfterMidnightMapToTheNextDay()
    {
        var g = Grid(Data(Array.Empty<long>()));
        Assert.Equal(Slot(new DateTime(2026, 12, 8, 0, 0, 0)), g.SlotAt(0, 7)); // Monday night's 00:00 row = Tuesday 00:00
        Assert.Equal(Slot(new DateTime(2026, 12, 7, 23, 0, 0)), g.SlotAt(0, 6));
        Assert.Equal(Slot(new DateTime(2026, 12, 7, 17, 0, 0)), g.SlotAt(0, 0));
    }

    [Fact]
    public void Sunday0100StaysInsideTheWindow()
    {
        var hours = new VisibleHours(17, 2);
        var w = WeekWindow.For(Monday, Utc, hours.OverflowHours);
        var g = new WeekGrid(w, hours, Utc, Data(Array.Empty<long>()));
        var s = g.SlotAt(6, 8); // Sunday night, 01:00 row
        Assert.InRange(s, w.From, w.To - 1);
        g.Toggle(6, 8);
        Assert.All(g.SlotsToSave(), x => Assert.InRange(x, w.From, w.To - 1));
        Assert.Contains(s, g.SlotsToSave());
    }

    [Fact]
    public void SaveKeepsSlotsInHiddenHours()
    {
        var hidden = Slot(new DateTime(2026, 12, 7, 10, 0, 0)); // Monday 10:00, not a visible row
        var g = Grid(Data(new[] { hidden }));
        g.Toggle(0, 1); // Monday 18:00
        var saved = g.SlotsToSave();
        Assert.Equal(new[] { hidden, Slot(new DateTime(2026, 12, 7, 18, 0, 0)) }, saved);
    }

    [Fact]
    public void FreeCountIncludesMyUnsavedEdit()
    {
        var s = Slot(new DateTime(2026, 12, 7, 17, 0, 0));
        var g = Grid(Data(new[] { s }, new() { [s] = new long[] { 2 } }));
        Assert.Equal(2, g.FreeCount(0, 0));
        Assert.Equal(3, g.MemberCount);
        g.Toggle(0, 0);
        Assert.Equal(1, g.FreeCount(0, 0));
    }

    [Fact]
    public void MissingNamesListsMembersNotFree()
    {
        var s = Slot(new DateTime(2026, 12, 7, 17, 0, 0));
        var g = Grid(Data(Array.Empty<long>(), new() { [s] = new long[] { 2 } }));
        Assert.Equal(new[] { "Me", "Cy" }, g.MissingNames(0, 0));
        g.Toggle(0, 0);
        Assert.Equal(new[] { "Cy" }, g.MissingNames(0, 0));
    }

    [Fact]
    public void CopyFromPreviousWeekCopiesVisibleCellsOnly()
    {
        var prevMonday = Monday.AddDays(-7);
        var prevVisible = Slot(prevMonday.AddHours(18));
        var prevHidden = Slot(prevMonday.AddHours(10));
        var previous = Grid(Data(new[] { prevVisible, prevHidden }), prevMonday);
        var g = Grid(Data(Array.Empty<long>()));
        g.CopyFrom(previous);
        Assert.True(g.IsMine(0, 1)); // Monday 18:00
        Assert.Equal(new[] { Slot(Monday.AddHours(18)) }, g.SlotsToSave());
        Assert.True(g.IsDirty);
    }

    [Fact]
    public void SelectRaid()
    {
        var g = Grid(Data(Array.Empty<long>()));
        Assert.True(g.TrySelectRaid(0, 2, 5, out var start, out var end));
        Assert.Equal(4, end - start);
        Assert.Equal(g.SlotAt(0, 2), start);
        Assert.True(g.TrySelectRaid(0, 5, 2, out var s2, out var e2));
        Assert.Equal((start, end), (s2, e2));

        var allDay = Grid(Data(Array.Empty<long>()), hours: new VisibleHours(0, 0));
        Assert.True(allDay.TrySelectRaid(0, 0, 11, out _, out var e12)); // 12 rows is allowed
        Assert.False(allDay.TrySelectRaid(0, 0, 12, out _, out _)); // 13 rows is not
    }
}
