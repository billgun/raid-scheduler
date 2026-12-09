namespace RaidScheduler.Core;

/// <summary>
/// A slot is one UTC hour: slot = floor(unixSeconds / 3600). The Worker stores availability as slots.
/// </summary>
public static class TimeSlots
{
    const long SecondsPerHour = 3600;

    static long FloorDiv(long a, long b) => a / b - (a % b != 0 && (a < 0) != (b < 0) ? 1 : 0);

    public static long NowSlot(DateTimeOffset now) => FloorDiv(now.ToUnixTimeSeconds(), SecondsPerHour);

    /// <summary>Slot containing a local wall-clock time. A time skipped by daylight saving is moved forward an hour.</summary>
    public static long ToSlot(DateTime local, TimeZoneInfo tz)
    {
        var unspecified = DateTime.SpecifyKind(local, DateTimeKind.Unspecified);
        if (tz.IsInvalidTime(unspecified)) unspecified = unspecified.AddHours(1);
        var utc = TimeZoneInfo.ConvertTimeToUtc(unspecified, tz);
        return FloorDiv(new DateTimeOffset(utc, TimeSpan.Zero).ToUnixTimeSeconds(), SecondsPerHour);
    }

    /// <summary>Local wall-clock time at the start of a slot.</summary>
    public static DateTime ToLocal(long slot, TimeZoneInfo tz)
    {
        var utc = DateTimeOffset.FromUnixTimeSeconds(slot * SecondsPerHour).UtcDateTime;
        return TimeZoneInfo.ConvertTimeFromUtc(utc, tz);
    }
}
