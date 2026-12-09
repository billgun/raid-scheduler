namespace RaidScheduler.Core;

/// <summary>
/// The slot range [From, To) for one week: Monday 00:00 local to the next Monday 00:00 local,
/// plus <c>overflowHours</c>. The overflow keeps raid-night rows after midnight (Sunday 01:00)
/// inside the window, so saving them is never rejected as "outside the range".
/// GET and PUT must use the same window.
/// </summary>
public sealed record WeekWindow(DateTime MondayLocal, long From, long To)
{
    public static WeekWindow For(DateTime anyLocalDayInWeek, TimeZoneInfo tz, int overflowHours)
    {
        if (overflowHours is < 0 or > 24) throw new ArgumentOutOfRangeException(nameof(overflowHours));
        var day = anyLocalDayInWeek.Date;
        var monday = DateTime.SpecifyKind(day.AddDays(-(((int)day.DayOfWeek + 6) % 7)), DateTimeKind.Unspecified);
        var from = TimeSlots.ToSlot(monday, tz);
        var to = TimeSlots.ToSlot(monday.AddDays(7), tz) + overflowHours;
        return new WeekWindow(monday, from, to);
    }
}
