using RaidScheduler.Core;

namespace RaidScheduler.Tests;

public class ErrorTextTests
{
    [Fact]
    public void UnauthorizedExplainsHowToFix() =>
        Assert.Equal("That key isn't valid. Run /register again in Discord.",
            ErrorText.Describe(new ApiError(401, "unauthorized", "Missing or invalid member key.")));

    [Theory]
    [InlineData(409, "raid_overlaps", "This overlaps a confirmed raid (id 3). Cancel it first.")]
    [InlineData(0, "network", "Couldn't reach the server.")]
    [InlineData(0, "timeout", "The server took too long to answer.")]
    [InlineData(0, "not_configured", "Enter the server URL and your key in settings first.")]
    public void OtherErrorsKeepTheirOwnMessage(int status, string code, string message) =>
        Assert.Equal(message, ErrorText.Describe(new ApiError(status, code, message)));
}
