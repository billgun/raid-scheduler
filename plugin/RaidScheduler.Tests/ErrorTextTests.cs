using RaidScheduler.Core;

namespace RaidScheduler.Tests;

public class ErrorTextTests
{
    [Fact]
    public void UnauthorizedSaysToSignInAgain() =>
        Assert.Equal("You're signed out. Sign in with Discord again.",
            ErrorText.Describe(new ApiError(401, "unauthorized", "Not signed in.")));

    [Theory]
    [InlineData("invalid_code", "That code is wrong. Check it and try again.")]
    [InlineData("login_expired", "This sign-in has expired. Start again.")]
    [InlineData("not_a_member", "You are not a member of this static. Join it from the statics list.")]
    [InlineData("static_required", "Pick a static first.")]
    [InlineData("missing_role", "This static needs a role you don't have. Ask a leader for the raider role.")]
    [InlineData("not_in_server", "You are not in this static's Discord server.")]
    [InlineData("too_many_logins", "Too many sign-ins are in progress. Try again in a few minutes.")]
    public void NewCodesHavePlainWording(string code, string expected) =>
        Assert.Equal(expected, ErrorText.Describe(new ApiError(400, code, "server wording that is ignored")));

    [Theory]
    [InlineData(409, "raid_overlaps", "This overlaps a confirmed raid (id 3). Cancel it first.")]
    [InlineData(0, "network", "Couldn't reach the server.")]
    [InlineData(0, "timeout", "The server took too long to answer.")]
    [InlineData(0, "not_configured", "Sign in with Discord first.")]
    public void OtherErrorsKeepTheirOwnMessage(int status, string code, string message) =>
        Assert.Equal(message, ErrorText.Describe(new ApiError(status, code, message)));
}
