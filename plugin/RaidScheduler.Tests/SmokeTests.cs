using RaidScheduler.Core;

namespace RaidScheduler.Tests;

public class SmokeTests
{
    [Fact]
    public void CoreIsReferenced()
    {
        Assert.Equal("RaidScheduler.Core", typeof(CoreMarker).Namespace);
    }
}
