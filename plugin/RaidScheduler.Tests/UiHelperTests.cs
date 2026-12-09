using RaidScheduler.Core;

namespace RaidScheduler.Tests;

public class UiHelperTests
{
    static async Task<(bool taken, T? value)> WaitForTake<T>(Pending<T> p)
    {
        for (int i = 0; i < 200; i++)
        {
            if (p.TryTake(out var v)) return (true, v);
            await Task.Delay(10);
        }
        return (false, default);
    }

    [Fact]
    public async Task PendingRefusesASecondStart()
    {
        var gate = new TaskCompletionSource<int>();
        var p = new Pending<int>();
        Assert.True(p.TryStart(() => gate.Task));
        Assert.True(p.IsRunning);
        var secondRan = false;
        Assert.False(p.TryStart(() => { secondRan = true; return Task.FromResult(2); }));
        await Task.Delay(30);
        Assert.False(secondRan);
        gate.SetResult(1);
        var (taken, value) = await WaitForTake(p);
        Assert.True(taken);
        Assert.Equal(1, value);
    }

    [Fact]
    public async Task PendingHandsTheResultOverOnce()
    {
        var gate = new TaskCompletionSource<string>();
        var p = new Pending<string>();
        p.TryStart(() => gate.Task);
        Assert.False(p.TryTake(out _)); // still running
        gate.SetResult("done");
        var (taken, value) = await WaitForTake(p);
        Assert.True(taken);
        Assert.Equal("done", value);
        Assert.False(p.TryTake(out _));
        Assert.False(p.IsRunning);
    }

    [Fact]
    public async Task PendingSurvivesAFaultedTask()
    {
        var p = new Pending<int>();
        p.TryStart(() => Task.FromException<int>(new InvalidOperationException("boom")));
        var (taken, value) = await WaitForTake(p);
        Assert.True(taken);
        Assert.Equal(0, value);
        Assert.IsType<InvalidOperationException>(p.LastException);
        Assert.False(p.IsRunning);
        Assert.True(p.TryStart(() => Task.FromResult(5)));
        Assert.Equal((true, 5), await WaitForTake(p));
    }

    [Theory]
    [InlineData(false, 0, true)]
    [InlineData(false, 3, false)]
    [InlineData(true, 0, false)]
    [InlineData(true, 3, false)]
    public void NobodyNotifiedOnlyWhenPostOffAndNoDms(bool announcePost, int dmOnCount, bool expected) =>
        Assert.Equal(expected, ConfirmPolicy.NobodyNotified(announcePost, dmOnCount));

    [Fact]
    public void UpcomingRaidsFilter()
    {
        RaidSummary R(long id, long s, long e, string status = "confirmed") => new(id, s, e, null, null, status);
        var raids = new[]
        {
            R(1, 50, 52),                // ended
            R(2, 100, 103),              // started, not ended: kept
            R(3, 200, 202, "cancelled"), // cancelled: dropped
            R(4, 150, 152),              // future
            R(5, 90, 100),               // ends exactly now: dropped
        };
        var result = UpcomingRaids.Filter(raids, 100);
        Assert.Equal(new long[] { 2, 4 }, result.Select(r => r.Id));
    }

    [Fact]
    public void DutySearch()
    {
        var all = new List<DutyEntry>
        {
            new(1, "Anabaseios: The Ninth Circle (Savage)"),
            new(2, "Abyssos: The Fifth Circle (Savage)"),
            new(3, "The Epic of Alexander (Ultimate)"),
        };
        Assert.Equal(new uint[] { 1, 2 }, DutyFilter.Search(all, "CIRCLE").Select(d => d.Id));
        Assert.Equal(new uint[] { 1 }, DutyFilter.Search(all, "ninth").Select(d => d.Id));
        Assert.Equal(new uint[] { 1, 2, 3 }, DutyFilter.Search(all, "").Select(d => d.Id));
        Assert.Equal(new uint[] { 1, 2, 3 }, DutyFilter.Search(all, "   ").Select(d => d.Id));
        Assert.Empty(DutyFilter.Search(all, "zzz"));
    }
}
