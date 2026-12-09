namespace RaidScheduler.Core;

/// <summary>
/// The week grid: 7 day columns by N hour rows. Holds the member's own slots as a set of slot numbers,
/// so hours hidden by the visible-hours setting are kept automatically and saved back unchanged.
/// </summary>
public sealed class WeekGrid
{
    public const int Days = 7;
    const int MaxRaidHours = 12;

    readonly WeekWindow window;
    readonly VisibleHours hours;
    readonly TimeZoneInfo tz;
    readonly WeekData data;
    readonly HashSet<long> mine;
    HashSet<long> saved;

    public WeekGrid(WeekWindow window, VisibleHours hours, TimeZoneInfo tz, WeekData data)
    {
        this.window = window;
        this.hours = hours;
        this.tz = tz;
        this.data = data;
        mine = new HashSet<long>(data.Mine);
        saved = new HashSet<long>(mine);
    }

    public int RowCount => hours.Rows.Count;
    public int MemberCount => data.Members.Count;
    public bool IsDirty => !mine.SetEquals(saved);

    /// <summary>The slot for a cell. Rows after midnight are on the next calendar day (raid-night mapping).</summary>
    public long SlotAt(int day, int row)
    {
        CheckCell(day, row);
        var local = window.MondayLocal.AddDays(day + (hours.RowIsNextDay(row) ? 1 : 0)).AddHours(hours.Rows[row]);
        return TimeSlots.ToSlot(local, tz);
    }

    public bool IsMine(int day, int row) => mine.Contains(SlotAt(day, row));

    public bool SetCell(int day, int row, bool value)
    {
        var slot = SlotAt(day, row);
        if (value) mine.Add(slot); else mine.Remove(slot);
        return value;
    }

    /// <summary>Flips a cell and returns its new state.</summary>
    public bool Toggle(int day, int row) => SetCell(day, row, !IsMine(day, row));

    /// <summary>How many members are free in a cell: others as the server knows them, me as edited here.</summary>
    public int FreeCount(int day, int row)
    {
        var slot = SlotAt(day, row);
        return OthersFree(slot).Count + (mine.Contains(slot) ? 1 : 0);
    }

    /// <summary>Display names of members who are not free in a cell (shown to leaders on hover).</summary>
    public IReadOnlyList<string> MissingNames(int day, int row)
    {
        var slot = SlotAt(day, row);
        var others = OthersFree(slot);
        return data.Members
            .Where(m => m.Id == data.Me ? !mine.Contains(slot) : !others.Contains(m.Id))
            .Select(m => m.DisplayName)
            .ToList();
    }

    /// <summary>Every slot of mine in the window, hidden hours included, sorted.</summary>
    public IReadOnlyList<long> SlotsToSave() => mine.OrderBy(s => s).ToList();

    public void MarkSaved() => saved = new HashSet<long>(mine);

    /// <summary>Sets each visible cell to the same cell's state in another week (hidden slots are not touched).</summary>
    public void CopyFrom(WeekGrid previous)
    {
        for (int d = 0; d < Days; d++)
            for (int r = 0; r < RowCount; r++)
                SetCell(d, r, previous.IsMine(d, r));
    }

    /// <summary>
    /// A raid range from rows rowA..rowB (either order) of one day: start = first hour, end = last hour + 1.
    /// False if it would be longer than 12 hours (the Worker's limit).
    /// </summary>
    public bool TrySelectRaid(int day, int rowA, int rowB, out long startSlot, out long endSlot)
    {
        var a = SlotAt(day, rowA);
        var b = SlotAt(day, rowB);
        startSlot = Math.Min(a, b);
        endSlot = Math.Max(a, b) + 1;
        return endSlot - startSlot <= MaxRaidHours;
    }

    HashSet<long> OthersFree(long slot) =>
        data.Availability.TryGetValue(slot.ToString(), out var ids)
            ? ids.Where(id => id != data.Me).ToHashSet()
            : new HashSet<long>();

    void CheckCell(int day, int row)
    {
        if (day is < 0 or >= Days) throw new ArgumentOutOfRangeException(nameof(day));
        if (row < 0 || row >= RowCount) throw new ArgumentOutOfRangeException(nameof(row));
    }
}
