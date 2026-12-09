namespace RaidScheduler.Core;

/// <summary>Which UTC slot a grid cell stands for. Shared by the week grid and the all-calendars view.</summary>
public static class CellSlots
{
    /// <summary>The slot for a cell. Rows after midnight are on the next calendar day (raid-night mapping).</summary>
    public static long SlotAt(WeekWindow window, VisibleHours hours, TimeZoneInfo tz, int day, int row)
    {
        var local = window.MondayLocal.AddDays(day + (hours.RowIsNextDay(row) ? 1 : 0)).AddHours(hours.Rows[row]);
        return TimeSlots.ToSlot(local, tz);
    }
}
