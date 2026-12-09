namespace RaidScheduler.Core;

/// <summary>
/// The hours of the day shown as grid rows, e.g. 17 to 2 = 17:00 through 01:00.
/// EndHour is exclusive. StartHour == EndHour means all 24 hours starting at StartHour.
/// Rows after midnight belong to the same raid night (so Sunday's 01:00 row is early next Monday).
/// </summary>
public sealed record VisibleHours
{
    public int StartHour { get; }
    public int EndHour { get; }
    public IReadOnlyList<int> Rows { get; }

    public VisibleHours(int startHour, int endHour)
    {
        if (startHour is < 0 or > 23) throw new ArgumentOutOfRangeException(nameof(startHour));
        if (endHour is < 0 or > 23) throw new ArgumentOutOfRangeException(nameof(endHour));
        StartHour = startHour;
        EndHour = endHour;
        var rows = new List<int>();
        var h = startHour;
        do
        {
            rows.Add(h);
            h = (h + 1) % 24;
        } while (h != endHour);
        Rows = rows;
    }

    /// <summary>True when this row is after midnight, i.e. belongs to the next calendar day.</summary>
    public bool RowIsNextDay(int rowIndex) => Rows[rowIndex] < StartHour;

    /// <summary>How many rows fall after midnight. The week window is extended by this many hours.</summary>
    public int OverflowHours => Rows.Count(h => h < StartHour);
}
